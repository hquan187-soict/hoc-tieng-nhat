#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

simulator_id=$(xcrun simctl list devices available --json | python3 -c '
import json, sys
runtimes = json.load(sys.stdin)["devices"]
for runtime in sorted(runtimes, reverse=True):
    for device in runtimes[runtime]:
        if device["name"] == "iPhone 17 Pro":
            print(device["udid"])
            sys.exit(0)
sys.exit("iPhone 17 Pro Simulator is required for iOS verification")
')
mkdir -p build
result_root=$(mktemp -d "$PWD/build/p08-ui-XXXXXX")
selection=(-skip-testing:HTNUITests/OfflineUITests/testPublishedCatalogOffline
           -skip-testing:HTNUITests/OfflineUITests/testInvalidatedExamScoreAfterSync
           -skip-testing:HTNUITests/OfflineUITests/testOfflineExerciseSyncsExactlyOnceAfterRelaunch
           -skip-testing:HTNUITests/OfflineUITests/testRevokedSessionKeepsPendingReviewsAfterRelaunch
           -skip-testing:HTNUITests/OfflineUITests/testRetentionPreviewMatchesWebAfterRelaunch
           -skip-testing:HTNUITests/OfflineUITests/testAssistedAndPassiveRecall
           -skip-testing:HTNUITests/OfflineUITests/testOrderedUndoAfterRelaunch
           -skip-testing:HTNUITests/OfflineUITests/testJapaneseKeyboardComposition)
if [[ -n "${HTN_IOS_TEST_ONLY:-}" ]]; then
    selection=(-only-testing:"$HTN_IOS_TEST_ONLY")
fi
cleanup() {
    status=$?
    trap - EXIT
    if app_data=$(xcrun simctl get_app_container "$simulator_id" dev.hoctiengnhat.app data 2>/dev/null); then
        tests="$app_data/Library/Application Support/HTN-P08-UITest"
        if [[ -d "$tests" ]]; then trash "$tests" || status=1; fi
    fi
    if xcrun simctl get_app_container "$simulator_id" dev.hoctiengnhat.app.uitests.xctrunner app >/dev/null 2>&1; then
        xcrun simctl uninstall "$simulator_id" dev.hoctiengnhat.app.uitests.xctrunner || status=1
    fi
    xcrun simctl shutdown all || status=1
    exit "$status"
}
trap cleanup EXIT
if ! xcodebuild -project apps/ios/HTN.xcodeproj -scheme HTN -destination "id=$simulator_id" \
    -derivedDataPath build/ios-ui CODE_SIGNING_ALLOWED=NO -parallel-testing-enabled NO \
    -resultBundlePath "$result_root/Tests.xcresult" "${selection[@]}" test > "$result_root/xcodebuild.log" 2>&1; then
    tail -90 "$result_root/xcodebuild.log"
    exit 1
fi
rg 'Test Case .*passed|\*\* TEST SUCCEEDED' "$result_root/xcodebuild.log"
echo "iOS Simulator evidence: $result_root"
