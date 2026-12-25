import Foundation

struct ListeningFixture {
    struct Track: Decodable, Identifiable {
        let id: String
        let level: String
        let japanese: String
        let vietnamese: String
        let answers: [String]

        static func answerKey(_ text: String) -> String {
            ExerciseQuestion.answerKey(text).replacingOccurrences(of: #"[。？！?.!]+$"#, with: "", options: .regularExpression)
        }

        func matches(_ text: String) -> Bool {
            let key = Self.answerKey(text)
            return !key.isEmpty && answers.contains { Self.answerKey($0) == key }
        }
    }

    private struct Content: Decodable { let tracks: [Track] }
    private let root: URL
    private let manifest: VerifiedPlaylist
    let tracks: [Track]

    init(root: URL) throws {
        self.root = root
        let playlist = try VerifiedPlaylist.decode(Data(contentsOf: root.appendingPathComponent("audio.json")))
        let content = try JSONDecoder().decode(Content.self, from: Data(contentsOf: root.appendingPathComponent("listening.json")))
        guard playlist.clips.map(\.id) == content.tracks.map(\.id),
              Set(content.tracks.map(\.level)) == ["N5", "N4", "N3"],
              content.tracks.allSatisfy({ !$0.japanese.isEmpty && !$0.vietnamese.isEmpty && !$0.answers.isEmpty &&
                  $0.answers.allSatisfy { !Track.answerKey($0).isEmpty } }) else { throw ContentPackError.invalidPack }
        manifest = playlist
        tracks = content.tracks
    }

    func audio(for id: String) throws -> Data {
        guard let clip = manifest.clips.first(where: { $0.id == id }) else { throw ContentPackError.invalidPack }
        let data = try Data(contentsOf: root.appendingPathComponent(clip.id + ".wav"))
        guard clip.validate(data) else { throw ContentPackError.invalidPack }
        return data
    }
}

#if os(iOS)
@preconcurrency import AVFoundation
import SwiftUI

@MainActor
public final class LessonAudio: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    @Published public private(set) var status = ""
    /// The status then says why there was no sound.
    @Published public private(set) var failed = false
    private let session = AVAudioSession.sharedInstance()
    private var player: AVAudioPlayer?
    private let speech = AVSpeechSynthesizer()
    private var utterance: ObjectIdentifier?
    private var active = false
    private var voice: AVSpeechSynthesisVoice?
    private var clips: [String: VerifiedPlaylist.Clip] = [:]

    /// Opens the speaker and finds the voice when a card appears, so the first tap is neither late nor cut.
    public func prepare(store: OfflineAudioStore? = nil) async {
        speech.usesApplicationAudioSession = true
        speech.delegate = self
        try? activate()
        voice = await Task.detached { AVSpeechSynthesisVoice.speechVoices().first { $0.language == "ja-JP" } }.value
        if utterance == nil, player == nil, let voice {
            // The voice itself loads with its first words, so those are silent.
            let warm = AVSpeechUtterance(string: "あ")
            warm.voice = voice
            warm.volume = 0
            speech.speak(warm)
        }
        if let list = try? await store?.active() {
            clips = Dictionary(list.clips.filter { $0.language == "ja-JP" }.map { ($0.transcript ?? $0.label, $0) }, uniquingKeysWith: { first, _ in first })
        }
    }

    /// Gives the speaker back when the screen goes away.
    public func close() {
        stop()
        if active {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            active = false
        }
    }

    func sample(_ data: Data, rate: Float) {
        stop()
        do {
            let next = try AVAudioPlayer(data: data)
            next.enableRate = true
            next.rate = rate
            next.delegate = self
            try activate()
            player = next
            guard next.play() else { throw ContentPackError.downloadFailed }
            status = "Đang phát audio ngoại tuyến."
        } catch {
            unavailable("Chưa phát được audio mẫu.")
        }
    }

    func read(_ text: String, rate: Float) {
        stop()
        voice = voice ?? AVSpeechSynthesisVoice.speechVoices().first { $0.language == "ja-JP" }
        guard let voice else {
            unavailable("Chưa có giọng Nhật trên máy.")
            return
        }
        do {
            try activate()
            let next = AVSpeechUtterance(string: text)
            next.voice = voice
            next.rate = AVSpeechUtteranceDefaultSpeechRate * rate
            utterance = ObjectIdentifier(next)
            speech.delegate = self
            speech.usesApplicationAudioSession = true
            status = "Đang dùng giọng trên thiết bị."
            speech.speak(next)
        } catch { unavailable("Chưa mở được giọng Nhật.") }
    }

    private func activate() throws {
        // Cards open the speaker before anyone asks for sound, so music from another app keeps playing.
        if !active { try session.setCategory(.playback, options: .mixWithOthers) }
        // Always asked for again: a phone call may have closed it.
        try session.setActive(true)
        active = true
    }

    func changeSpeed(_ speed: Float) {
        player?.rate = speed
        if utterance != nil { stop() }
    }

    public func pronounce(_ text: String, store: OfflineAudioStore?) async {
        if let store, let clip = clips[text], let data = try? await store.clip(clip) {
            sample(data, rate: 1)
        } else { read(text, rate: 1) }
    }

    public func stop() {
        player?.stop()
        player = nil
        utterance = nil
        if speech.isSpeaking { speech.stopSpeaking(at: .immediate) }
        failed = false
        status = ""
    }

    func unavailable(_ message: String) {
        stop()
        status = message
        failed = true
    }

    public nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let id = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let playing = self.player, ObjectIdentifier(playing) == id else { return }
            self.stop()
            self.status = flag ? "Đã phát câu mẫu." : "Audio bị gián đoạn."
        }
    }

    public nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor [weak self] in
            guard let self, self.utterance == id else { return }
            self.stop()
            self.status = "Đã đọc xong."
        }
    }
}

public struct ExerciseRecordingView: View {
    private let recording: Exercise.Recording
    @StateObject private var player = LessonAudio()

    public init(_ recording: Exercise.Recording) { self.recording = recording }

    public var body: some View {
        Button("Nghe tiếng Nhật") { player.sample(recording.wav, rate: 1) }
            .onDisappear { player.close() }
        if !player.status.isEmpty { Text(player.status) }
        Text("\(recording.credit) · \(recording.license)").font(.caption)
        #if DEBUG && targetEnvironment(simulator)
        Text("\(recording.key) · \(recording.trackID) · \(recording.sha256)").font(.caption)
        #endif
    }
}

public struct ListeningPracticeView: View {
    private enum Transcript: String, CaseIterable {
        case after = "Sau đối chiếu"
        case tap = "Bấm để xem"
        case always = "Luôn hiện"
    }

    private let source: URL?
    private let row: Color
    private let beforePlaying: () -> Void
    @Environment(\.scenePhase) private var phase
    @StateObject private var audio = LessonAudio()
    @State private var fixture: ListeningFixture?
    @State private var loadFailed = false
    @State private var level: String
    @State private var index = 0
    @State private var speed: Float = 1
    @State private var transcript = Transcript.after
    @State private var revealed = false
    @State private var shadowing = false
    @FocusState private var editingAnswer: Bool
    @State private var answer = ""
    @State private var romaji = false
    @State private var result = ""

    public init(level: String, source: URL?, row: Color, beforePlaying: @escaping () -> Void) {
        _level = State(initialValue: ["N5", "N4", "N3"].contains(level) ? level : "N5")
        self.source = source
        self.row = row
        self.beforePlaying = beforePlaying
    }

    public var body: some View {
        List { Group {
            if let fixture {
                let tracks = fixture.tracks.filter { $0.level == level }
                Section("Nghe từng câu") {
                    Picker("Cấp độ nghe", selection: $level) {
                        ForEach(["N5", "N4", "N3"], id: \.self) { Text($0).tag($0) }
                    }
                    Picker("Tốc độ", selection: $speed) {
                        Text("0,75×").tag(Float(0.75))
                        Text("1×").tag(Float(1))
                        Text("1,25×").tag(Float(1.25))
                    }
                    if tracks.indices.contains(index) {
                        let track = tracks[index]
                        Picker("Câu nghe", selection: $index) {
                            ForEach(tracks.indices, id: \.self) { position in
                                Text("Câu \(position + 1)").tag(position)
                            }
                        }
                        Button("Phát lại câu") {
                            do {
                                let data = try fixture.audio(for: track.id)
                                beforePlaying()
                                audio.sample(data, rate: speed)
                            } catch { audio.unavailable("Chưa đọc được audio mẫu đã xác minh.") }
                        }
                        Button("Đọc bằng giọng thiết bị") {
                            beforePlaying()
                            audio.read(track.japanese, rate: speed)
                        }
                        if !audio.status.isEmpty {
                            Text(audio.status)
                            Button("Dừng nghe") { audio.stop() }
                        }
                    }
                }
                if tracks.indices.contains(index) {
                    let track = tracks[index]
                    Section("Transcript") {
                        Picker("Hiện transcript", selection: $transcript) {
                            ForEach(Transcript.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                        if transcript == .tap {
                            Button(revealed ? "Ẩn lời câu này" : "Hiện lời câu này") { revealed.toggle() }
                        }
                        if transcript == .always || (transcript == .tap && revealed) || (transcript == .after && !result.isEmpty) {
                            JapaneseText([JapaneseSegment(track.japanese)], furigana: false)
                            Text(track.vietnamese)
                        }
                        Toggle("Shadowing", isOn: $shadowing)
                        if shadowing { Text("Phát câu, rồi nhắc lại ngay theo nhịp của mẫu.") }
                    }
                    Section("Chính tả") {
                        TextField("Câu tiếng Nhật nghe được", text: $answer)
                            .focused($editingAnswer)
                            .onChange(of: answer) { _, _ in result = "" }
                        Toggle("Đổi romaji sang kana", isOn: $romaji)
                            .onChange(of: romaji) { _, _ in result = "" }
                        let input = romaji ? kanaFromRomaji(answer) : answer
                        if romaji && !answer.isEmpty {
                            JapaneseText([JapaneseSegment(input)], furigana: false)
                        }
                        Button("Đối chiếu") {
                            editingAnswer = false
                            result = track.matches(input) ? "Khớp một đáp án trong mẫu."
                                : "Câu nhập khác transcript mẫu. Nghe lại và đối chiếu."
                        }.disabled(ListeningFixture.Track.answerKey(input).isEmpty || answer.count > 500)
                        if !result.isEmpty { Text(result) }
                    }
                }
                Section {
                    Link("HTS Voice Mei · Nagoya Institute of Technology · CC BY 3.0",
                         destination: URL(string: "https://creativecommons.org/licenses/by/3.0/")!)
                } footer: { Text("Audio tổng hợp có sẵn trên thiết bị.") }
            } else {
                Text(loadFailed ? "Chưa mở được bộ nghe mẫu." : "Đang mở bộ nghe mẫu…")
            }
        }.listRowBackground(row) }
        .navigationTitle("Luyện nghe và chính tả")
        .task {
            guard fixture == nil else { return }
            do {
                guard let source else { throw ContentPackError.noPack }
                fixture = try ListeningFixture(root: source)
            } catch { loadFailed = true }
        }
        .onChange(of: level) { _, _ in index = 0; resetQuestion() }
        .onChange(of: index) { _, _ in resetQuestion() }
        .onChange(of: speed) { _, value in audio.changeSpeed(value) }
        .onChange(of: phase) { _, value in if value != .active { audio.close() } }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { event in
            if event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
                audio.close()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { event in
            if event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                audio.stop()
            }
        }
        .onDisappear { audio.close() }
    }

    private func resetQuestion() {
        audio.stop()
        editingAnswer = false
        answer = ""
        result = ""
        revealed = false
    }
}
#endif
