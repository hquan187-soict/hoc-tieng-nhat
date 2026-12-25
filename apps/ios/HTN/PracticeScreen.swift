import HTNCore
import SwiftUI

struct PracticeScreen: View {
    @ObservedObject var model: OfflineModel
    @ObservedObject var player: OfflinePlayer
    @AppStorage("htn-study-level") private var level = "N5"
    @AppStorage("htn-cellular-download") private var cellular = false

    private var showExercises: Bool {
        #if DEBUG && targetEnvironment(simulator)
        if model.useFixtureExam, model.content != nil { return true }
        #endif
        return model.pack != nil
    }

    var body: some View {
        PaperList {
            Section { LevelPicker(level: $level) }
            Section("Nghe") {
                NavigationLink("Luyện nghe và chính tả") {
                    ListeningPracticeView(level: level, source: Bundle.main.resourceURL?.appendingPathComponent("OfflineFixture/P11"), row: Paper.surface) {
                        if !player.title.isEmpty { player.stop() }
                    }.studySurface()
                }
                NavigationLink("Playlist ngoại tuyến") { OfflineAudioScreen(model: model, player: player, cellular: cellular) }
            }
            if showExercises {
                ExerciseLibrary(pack: model.pack, model: model, level: level).id(model.session?.sessionId)
            }
        }.navigationTitle("Luyện thêm")
    }
}

struct LevelPicker: View {
    @Binding var level: String
    var body: some View {
        Picker("Cấp độ", selection: $level) {
            ForEach(["N5", "N4", "N3"], id: \.self) { Text($0).tag($0) }
        }.pickerStyle(.segmented)
    }
}
