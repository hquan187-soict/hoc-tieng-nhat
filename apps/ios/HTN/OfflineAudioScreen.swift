@preconcurrency import AVFoundation
import HTNCore
import MediaPlayer
import SwiftUI

@MainActor
final class OfflinePlayer: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    @Published private(set) var playing = false
    @Published private(set) var title = ""
    @Published private(set) var status = ""
    @Published private(set) var remaining: Int?
    @Published private(set) var loading = false
    @Published private(set) var position = 0.0
    @Published var speed: Float = 1 { didSet { player?.rate = speed; nowPlaying() } }
    @Published var looping = false
    private(set) var studyClip: VerifiedPlaylist.Clip?
    var duration: Double { player?.duration ?? 0 }
    private var player: AVAudioPlayer?

    func prepare(_ clip: VerifiedPlaylist.Clip, store: OfflineAudioStore) async {
        stop()
        let id = playbackID
        do {
            let bytes = try await store.clip(clip)
            guard playbackID == id, !Task.isCancelled else { return }
            let next = try AVAudioPlayer(data: bytes)
            next.enableRate = true
            next.delegate = self
            guard next.prepareToPlay() else { throw ContentPackError.downloadFailed }
            player = next
            studyClip = clip
            title = clip.label
            status = ""
            configureControls()
            tick = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
                Task { @MainActor [weak self] in self?.follow() }
            }
        } catch {
            if playbackID == id { status = "Không mở được bài nghe. Hãy tải lại học liệu." }
        }
    }

    func seek(_ time: Double) {
        position = max(0, min(time, duration))
        player?.currentTime = position
        nowPlaying()
    }

    private func follow() {
        guard playing, let player, player.isPlaying else { return }
        if looping, let line = studyClip?.lesson?.sentence(at: position), player.currentTime >= line.end {
            seek(line.start)
        } else { position = player.currentTime }
    }

    private var playbackID = UUID()
    private var data: [(VerifiedPlaylist.Clip, Data)] = []
    private let synthesizer = AVSpeechSynthesizer()
    private var speech: [(String, AVSpeechSynthesisVoice)] = []
    private var utteranceID: ObjectIdentifier?
    private var index = 0
    private var timer = PlaybackTimer()
    private var tick: Timer?
    private var backgroundObservers: [NSObjectProtocol] = []
    private let audio = AVAudioSession.sharedInstance()
    private let remote = MPRemoteCommandCenter.shared()
    private var remoteActions: [(MPRemoteCommand, Any)] = []

    func start(store: OfflineAudioStore, playlist: VerifiedPlaylist, minutes: Int) async {
        guard !loading else { return }
        stop()
        let id = playbackID
        loading = true
        defer { if playbackID == id { loading = false } }
        do {
            for track in playlist.clips {
                let clip = try await store.clip(track)
                guard playbackID == id else { return }
                data.append((track, clip))
            }
            startControls(minutes: minutes)
            try playClip()
        } catch {
            guard playbackID == id else { return }
            stop()
            status = "Chưa phát được. Hãy tải lại playlist để kiểm tra tệp."
        }
    }

    func startSpeech(entries: [KnowledgeEntry], minutes: Int) {
        stop()
        let voices = AVSpeechSynthesisVoice.speechVoices()
        guard let japanese = voices.first(where: { $0.language == "ja-JP" }),
              let vietnamese = voices.first(where: { $0.language == "vi-VN" }) else {
            status = "Cần giọng Nhật và Việt trên iPhone để đọc ngoại tuyến."
            return
        }
        speech = entries.flatMap { entry -> [(String, AVSpeechSynthesisVoice)] in
            guard let sense = entry.senses.first else { return [] }
            return [(entry.readings.first ?? entry.text, japanese), (sense.meaning, vietnamese)]
        }
        guard !speech.isEmpty else { status = "Chưa có từ vựng để đọc."; return }
        synthesizer.delegate = self
        synthesizer.usesApplicationAudioSession = true
        startControls(minutes: minutes)
        do { try speakSegment() } catch { stop(); status = "Chưa mở được giọng đọc." }
    }

    private func startControls(minutes: Int) {
        timer.start(minutes: minutes, now: .now)
        index = 0
        configureControls()
        tick = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.updateClock() }
        }
        updateClock()
    }

    private func speakSegment() throws {
        guard timer.permits(at: .now), speech.indices.contains(index) else { stop(); return }
        try audio.setCategory(.playback)
        try audio.setActive(true)
        let (text, voice) = speech[index]
        let item = AVSpeechUtterance(string: text)
        item.voice = voice
        item.postUtteranceDelay = 0.7
        utteranceID = ObjectIdentifier(item)
        title = voice.language == "ja-JP" ? "Đang đọc tiếng Nhật" : "Đang đọc tiếng Việt"
        playing = true
        status = "Đang phát ngoại tuyến"
        nowPlaying()
        synthesizer.speak(item)
    }

    private func playClip() throws {
        guard timer.permits(at: .now), data.indices.contains(index) else { stop(); return }
        let item = data[index]
        try audio.setCategory(.playback)
        try audio.setActive(true)
        let next = try AVAudioPlayer(data: item.1)
        next.delegate = self
        guard next.play() else { throw ContentPackError.downloadFailed }
        player = next
        title = item.0.label
        playing = true
        status = "Đang phát ngoại tuyến"
        nowPlaying()
    }

    func pause() {
        timer.park(wasPlaying: false)
        pauseAudio()
    }

    private func pauseAudio() {
        player?.pause()
        if !speech.isEmpty { synthesizer.pauseSpeaking(at: .immediate) }
        playing = false
        if player != nil || !speech.isEmpty { status = "Đã tạm dừng" }
        nowPlaying()
    }

    func resume() {
        guard timer.permits(at: .now), player != nil || !speech.isEmpty else { updateClock(); return }
        do {
            try audio.setCategory(.playback)
            try audio.setActive(true)
            if let player {
                if position >= player.duration { seek(0) }
                guard player.play() else { throw ContentPackError.downloadFailed }
            } else if synthesizer.isPaused {
                guard synthesizer.continueSpeaking() else { throw ContentPackError.downloadFailed }
            } else if !synthesizer.isSpeaking {
                try speakSegment()
            }
            playing = true
            status = "Đang phát ngoại tuyến"
            nowPlaying()
        } catch { status = "Chưa thể phát tiếp." }
    }

    func stop() {
        playbackID = UUID()
        loading = false
        let wasActive = playing || player != nil || !speech.isEmpty
        player?.stop()
        player = nil
        studyClip = nil
        position = 0
        looping = false
        speed = 1
        data = []
        utteranceID = nil
        speech = []
        synthesizer.stopSpeaking(at: .immediate)
        playing = false
        title = ""
        remaining = nil
        status = "Đã dừng"
        timer.cancel()
        tick?.invalidate()
        tick = nil
        for (command, action) in remoteActions { command.removeTarget(action) }
        remoteActions = []
        for observer in backgroundObservers { NotificationCenter.default.removeObserver(observer) }
        backgroundObservers = []
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        if wasActive { try? audio.setActive(false, options: [.notifyOthersOnDeactivation]) }
    }

    func updateClock() {
        guard let deadline = timer.deadline else { return }
        remaining = max(0, Int(ceil(deadline.timeIntervalSinceNow)))
        if !timer.permits(at: .now) {
            stop()
            status = "Đã hết giờ nghe"
        }
    }

    private func nowPlaying() {
        guard player != nil || !speech.isEmpty else { return }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyAlbumTitle: "Học Tiếng Nhật",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? speed : 0,
        ]
        if let player {
            info[MPMediaItemPropertyPlaybackDuration] = player.duration
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = player.currentTime
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func configureControls() {
        remoteActions = [
            (remote.playCommand, remote.playCommand.addTarget { [weak self] _ in
                Task { @MainActor [weak self] in self?.resume() }
                return .success
            }),
            (remote.pauseCommand, remote.pauseCommand.addTarget { [weak self] _ in
                Task { @MainActor [weak self] in self?.pause() }
                return .success
            }),
            (remote.togglePlayPauseCommand, remote.togglePlayPauseCommand.addTarget { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if self.playing { self.pause() } else { self.resume() }
                }
                return .success
            }),
        ]
        let events = NotificationCenter.default
        backgroundObservers = [
            events.addObserver(forName: AVAudioSession.interruptionNotification, object: audio, queue: .main) { [weak self] event in
                let type = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                let options = event.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
                Task { @MainActor [weak self] in self?.interrupt(type: type, options: options) }
            },
            events.addObserver(forName: AVAudioSession.routeChangeNotification, object: audio, queue: .main) { [weak self] event in
                if event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                    Task { @MainActor [weak self] in self?.pause() }
                }
            },
        ]
    }

    private func interrupt(type: UInt?, options: UInt) {
        if type == AVAudioSession.InterruptionType.began.rawValue {
            timer.park(wasPlaying: playing)
            pauseAudio()
        } else if type == AVAudioSession.InterruptionType.ended.rawValue,
                  timer.resume(at: .now, systemAllows: AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume)) {
            resume()
        }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        let identity = ObjectIdentifier(player)
        Task { @MainActor [weak self] in
            guard let self, let current = self.player, ObjectIdentifier(current) == identity else { return }
            if let clip = self.studyClip {
                self.playing = false
                self.seek(self.looping ? clip.lesson?.segments?.last?.start ?? 0 : 0)
                if flag && self.looping { self.resume() }
                return
            }
            guard !self.data.isEmpty else { return }
            guard flag && self.timer.permits(at: .now) else { self.stop(); return }
            self.index = (self.index + 1) % self.data.count
            do { try self.playClip() } catch { self.stop() }
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let identity = ObjectIdentifier(utterance)
        Task { @MainActor [weak self] in
            guard let self, self.utteranceID == identity, !self.speech.isEmpty else { return }
            self.index = (self.index + 1) % self.speech.count
            if self.playing {
                do { try self.speakSegment() } catch { self.stop() }
            }
        }
    }
}

struct OfflineAudioScreen: View {
    @ObservedObject var model: OfflineModel
    @ObservedObject var player: OfflinePlayer
    let cellular: Bool
    @State private var playlist: VerifiedPlaylist?
    @State private var busy = false
    @State private var status = ""
    @State private var minutes = 5
    @State private var download: Task<Void, Never>?

    var body: some View {
        PaperList {
            let words = model.pack?.entries.filter { $0.kind == "vocabulary" } ?? []
            if playlist != nil || !words.isEmpty {
                Section("Nghe ngoại tuyến") {
                    Stepper("Hẹn giờ \(minutes) phút", value: $minutes, in: 5...60)
                    if player.title.isEmpty {
                        if let playlist, let store = model.audioStore {
                            Button("Phát") { Task { await player.start(store: store, playlist: playlist, minutes: minutes) } }
                                .disabled(player.loading)
                        }
                        if !words.isEmpty {
                            Button("Đọc Nhật → Việt") { player.startSpeech(entries: words, minutes: minutes) }
                                .disabled(player.loading)
                        }
                    } else {
                        Text(player.title)
                        Button(player.playing ? "Tạm dừng" : "Phát tiếp") {
                            if player.playing { player.pause() } else { player.resume() }
                        }
                        Button("Dừng") { player.stop() }
                    }
                    if let remaining = player.remaining {
                        Text("Còn \(remaining / 60):\(String(format: "%02d", remaining % 60))")
                            .monospacedDigit()
                    }
                    if !player.status.isEmpty { Text(player.status).foregroundStyle(Paper.muted) }
                }
            }
            Section("Tải để nghe") {
                if let playlist {
                    Text(playlist.title).font(.headline)
                    ForEach(playlist.clips) { track in
                        if let store = model.audioStore, track.transcript != nil {
                            NavigationLink("\(track.lesson?.level ?? String(track.id.prefix(2)).uppercased()) · Bài nghe \(track.id.suffix(3))") {
                                ListeningCard(player: player, clip: track, store: store)
                            }
                        } else { LabeledContent(track.label, value: track.language) }
                    }
                    Text(playlist.id.hasPrefix("catalog-") ? "Bài nghe đã có sẵn trên máy." : "Hai đoạn âm là dữ liệu thử nghiệm.").foregroundStyle(Paper.muted)
                }
                Button(playlist == nil ? "Tải playlist" : "Tải lại playlist") {
                    download = Task { await install() }
                }.disabled(busy || !model.online || model.audioStore == nil)
                #if DEBUG
                Button("Cài audio thử P08") { Task { await install(sample: true) } }.disabled(busy || model.audioStore == nil)
                #endif
                if busy {
                    ProgressView("Đang tải từng đoạn…")
                    Button("Dừng tải") { download?.cancel() }
                }
                if !status.isEmpty { Text(status).foregroundStyle(Paper.muted) }
            }
        }
        .navigationTitle("Playlist ngoại tuyến")
        .task { playlist = try? await model.audioStore?.active() }
    }

    private func install(sample: Bool = false) async {
        guard !busy, let store = model.audioStore else { return }
        busy = true
        status = ""
        defer { busy = false }
        do {
            if sample {
                guard let directory = Bundle.main.resourceURL?.appendingPathComponent("OfflineFixture") else { return }
                let manifest = try Data(contentsOf: directory.appendingPathComponent("audio.json"))
                playlist = try await store.install(manifest) { track in
                    try Data(contentsOf: directory.appendingPathComponent(track.id + ".wav"))
                }
            } else {
                guard let owner = model.owner else { status = "Đăng nhập để tải âm thanh."; return }
                let client = model.downloads
                let manifest = try await client.audioManifest(owner: owner, allowsCellular: cellular)
                playlist = try await store.install(manifest) { [cellular] track in
                    try await client.audioClip(track, owner: owner, allowsCellular: cellular)
                }
            }
            await model.loadClips()
            status = "Đã lưu playlist trên iPhone."
        } catch is CancellationError { status = "Đã dừng tải. Lần sau tải tiếp phần còn lại." }
        catch { status = "Tải hoặc kiểm tra thất bại. Playlist trước vẫn được giữ." }
    }
}

struct ListeningCard: View {
    @ObservedObject var player: OfflinePlayer
    let clip: VerifiedPlaylist.Clip
    let store: OfflineAudioStore
    @AppStorage("htn-hide-transcript") private var hidden = false
    @AppStorage("htn-ruby") private var ruby = RubyMode.level
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var answer = ""
    private var active: Double? { clip.lesson?.sentence(at: player.position)?.start }

    private func clock(_ seconds: Double) -> String {
        String(format: "%d:%02d", Int(seconds) / 60, Int(seconds) % 60)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                VStack(spacing: 8) {
                    HStack {
                        Text(clip.lesson?.level ?? String(clip.id.prefix(2)).uppercased())
                            .bold().padding(.horizontal, 10).padding(.vertical, 4)
                            .background(Paper.route(clip.lesson?.level ?? "N5").tint, in: Capsule())
                        Text("Bài nghe " + clip.id.suffix(3)).font(.headline)
                    }
                    if player.studyClip?.id == clip.id {
                        controls
                        Divider()
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 20) { switches.fixedSize() }
                            VStack { switches }
                        }
                        if !hidden { transcript }
                    } else if player.status.isEmpty { ProgressView() }
                    else { Text(player.status) }
                }.padding().background(ReviewSurface())
                if let lesson = clip.lesson {
                    Text(lesson.question).font(.headline)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 120))]) {
                        ForEach(lesson.choices, id: \.self) { option in
                            Button(option) { answer = option }
                                .buttonStyle(PlainStyle())
                                .overlay { if option == answer { RoundedRectangle(cornerRadius: 14).stroke(Paper.text, lineWidth: 4) } }
                                .accessibilityAddTraits(option == answer ? .isSelected : [])
                        }
                    }
                    if !answer.isEmpty {
                        Text((answer == lesson.answer ? "Đúng · " : "Chưa đúng · ") + lesson.explanation)
                    }
                }
            }.padding()
        }.studySurface().navigationTitle("Luyện nghe").navigationBarTitleDisplayMode(.inline)
        .task(id: clip.id) { await player.prepare(clip, store: store) }
        .onDisappear { if player.studyClip?.id == clip.id { player.stop() } }
    }

    @ViewBuilder private var switches: some View {
        Toggle("Ẩn lời thoại", isOn: $hidden)
        Picker("Phiên âm", selection: $ruby) { ForEach(RubyMode.allCases, id: \.self) { Text($0.label).tag($0) } }
    }

    @ViewBuilder private var controls: some View {
        Slider(value: Binding(get: { player.position }, set: player.seek), in: 0...max(player.duration, 0.01))
            .accessibilityLabel("Vị trí phát")
        HStack { Text(clock(player.position)); Spacer(); Text(clock(player.duration)) }
            .font(.subheadline.monospacedDigit()).foregroundStyle(Paper.muted)
        HStack(spacing: 28) {
            Button("Lùi 5 giây", systemImage: "gobackward.5") { player.seek(player.position - 5) }
            Button(player.playing ? "Tạm dừng" : "Phát", systemImage: player.playing ? "pause.fill" : "play.fill") {
                if player.playing { player.pause() } else { player.resume() }
            }.buttonStyle(ActionStyle(round: true))
            Button("Tiến 5 giây", systemImage: "goforward.5") { player.seek(player.position + 5) }
        }.labelStyle(.iconOnly).font(.title)
        HStack {
            Picker("Tốc độ", selection: $player.speed) {
                Text("0.75×").tag(Float(0.75))
                Text("1×").tag(Float(1))
                Text("1.25×").tag(Float(1.25))
            }
            Toggle("Lặp câu", isOn: $player.looping).toggleStyle(.button)
                .disabled(clip.lesson?.segments == nil)
        }
    }

    @ViewBuilder private var transcript: some View {
        if let segments = clip.lesson?.segments {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 4) {
                        ForEach(segments, id: \.start) { line in
                            Button { player.seek(line.start) } label: {
                                RubyText(parts: line.ruby?.map { JapaneseSegment($0.text, reading: $0.reading) }
                                    ?? [JapaneseSegment(line.text)], level: clip.lesson?.level ?? "N5", center: true)
                                    .allowsHitTesting(false).padding(8).frame(maxWidth: .infinity)
                                    .contentShape(Rectangle())
                                    .background(active == line.start ? Paper.route("N4").tint : .clear, in: RoundedRectangle(cornerRadius: 14))
                            }.buttonStyle(.plain).accessibilityLabel(line.text).id(line.start)
                        }
                    }
                }.frame(height: 180)
                .onChange(of: active, initial: true) { _, start in
                    if let start { withAnimation(reduce ? nil : .easeOut) { proxy.scrollTo(start, anchor: .center) } }
                }
            }
        } else { Text(clip.transcript ?? "") }
    }
}
