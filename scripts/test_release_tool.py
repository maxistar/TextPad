import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import release_tool


class ReleaseToolTest(unittest.TestCase):
    def test_master_push_classification(self):
        sha = "a" * 40
        pr = dict(number=257, merged_at="today", merge_commit_sha=sha,
                  base=dict(ref="master", repo=dict(id=1)),
                  head=dict(ref="release/1.31.2", repo=dict(id=1)))
        args = SimpleNamespace(merge_commit=sha, repository="maxistar/TextPad", repository_id=1)
        version = release_tool.Version("1.31.2", 63)

        def replay(pages, tagged=False, identity=version):
            def command(argv, **kwargs):
                if argv[0] == "gh":
                    return json.dumps(pages)
                if argv[1] == "rev-list":
                    return sha + " parent1 parent2"
                return "commit" if argv[1] == "cat-file" else sha

            with mock.patch.object(release_tool, "run", side_effect=command), \
                 mock.patch.object(release_tool, "git_is_ancestor", return_value=True), \
                 mock.patch.object(release_tool, "git_ref_exists", return_value=tagged), \
                 mock.patch.object(release_tool, "read_version_from_ref", side_effect=[version, identity]), \
                 mock.patch.object(release_tool, "validate_history"), \
                 mock.patch.object(release_tool, "validate_changelogs"), \
                 mock.patch("builtins.print") as output:
                release_tool.candidate(args)
                return json.loads(output.call_args.args[0])

        for prefix in ("release", "hotfix"):
            pr["head"]["ref"] = prefix + "/1.31.2"
            result = replay([[], [pr]])
            self.assertEqual(("candidate", sha, "v1.31.2", 257),
                             (result["status"], result["mergeCommit"], result["tag"], result["pr"]))
        for rows in ([], [dict(pr, merged_at=None)], [dict(pr, merge_commit_sha="other")],
                     [dict(pr, head=dict(ref="release/1.31.2", repo=dict(id=2)))],
                     [dict(pr, head=dict(ref="feature", repo=dict(id=1)))]):
            self.assertEqual("noop", replay([rows])["status"])
        self.assertEqual("noop", replay([[pr]], True)["status"])
        with self.assertRaises(release_tool.ReleaseError):
            replay([[pr]], True, release_tool.Version("1.31.2", 64))
        with self.assertRaises(release_tool.ReleaseError):
            replay([[pr], [pr]])
        with mock.patch.object(release_tool, "run", side_effect=[sha, release_tool.ReleaseError("API error")]), \
             mock.patch.object(release_tool, "git_is_ancestor", return_value=True):
            with self.assertRaisesRegex(release_tool.ReleaseError, "API error"):
                release_tool.candidate(args)

    def test_reads_single_gradle_version(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "build.gradle"
            path.write_text('defaultConfig {\n versionCode 60\n versionName "1.30.0"\n}\n')
            self.assertEqual(release_tool.Version("1.30.0", 60), release_tool.read_version(path))

    def test_rejects_competing_gradle_versions(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "build.gradle"
            path.write_text('versionCode 60\nversionCode 61\nversionName "1.30.0"\n')
            with self.assertRaises(release_tool.ReleaseError):
                release_tool.read_version(path)

    def test_semver_bumps_increment_code_once(self):
        current = release_tool.Version("1.30.9", 60)
        self.assertEqual(release_tool.Version("1.30.10", 61), release_tool.next_version(current, "patch", None))
        self.assertEqual(release_tool.Version("1.31.0", 61), release_tool.next_version(current, "minor", None))
        self.assertEqual(release_tool.Version("2.0.0", 61), release_tool.next_version(current, "major", None))
        self.assertEqual(release_tool.Version("3.2.1", 61), release_tool.next_version(current, None, "3.2.1"))

    def test_rejects_invalid_or_non_increasing_semver(self):
        current = release_tool.Version("1.30.0", 60)
        for value in ("1.30", "v1.31.0", "01.31.0", "1.29.0", "1.30.0"):
            with self.subTest(value=value), self.assertRaises(release_tool.ReleaseError):
                release_tool.next_version(current, None, value)

    def test_locale_discovery_and_changelog_validation(self):
        config = {
            "metadataRoot": "metadata", "requiredLocales": ["en-US", "ru-RU"],
            "ignoredLocales": [], "placeholderMarkers": ["TODO: RELEASE NOTES"],
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for locale in config["requiredLocales"]:
                base = root / "metadata" / locale
                base.mkdir(parents=True)
                (base / "title.txt").write_text("Title")
                changes = base / "changelogs"
                changes.mkdir()
                (changes / "61.txt").write_text("A useful note")
            self.assertEqual(["en-US", "ru-RU"], release_tool.discover_locales(config, root))
            release_tool.validate_changelogs(release_tool.Version("1.31.0", 61), config, root)
            (root / "metadata/en-US/changelogs/61.txt").write_text("TODO: RELEASE NOTES")
            with self.assertRaises(release_tool.ReleaseError):
                release_tool.validate_changelogs(release_tool.Version("1.31.0", 61), config, root)

    def test_release_config_is_machine_readable_and_complete(self):
        config = release_tool.load_config()
        self.assertEqual("dev", config["branches"]["development"])
        self.assertEqual("master", config["branches"]["stable"])
        self.assertEqual("v", config["tagPrefix"])
        self.assertTrue(config["requiredLocales"])
        self.assertTrue(config["placeholderMarkers"])

    def test_manifest_has_no_competing_version(self):
        manifest = release_tool.MANIFEST_PATH.read_text(encoding="utf-8")
        self.assertNotIn("android:versionCode", manifest)
        self.assertNotIn("android:versionName", manifest)

    def test_build_outputs_match_gradle_identity(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / "AndroidManifest.xml"
            metadata = root / "output-metadata.json"
            manifest.write_text(
                '<manifest xmlns:android="http://schemas.android.com/apk/res/android" '
                'android:versionCode="60" android:versionName="1.30.0"/>', encoding="utf-8"
            )
            metadata.write_text(json.dumps({"elements": [{"versionCode": 60, "versionName": "1.30.0"}]}))
            release_tool.verify_build_identity(release_tool.Version("1.30.0", 60), manifest, metadata)
            metadata.write_text(json.dumps({"elements": [{"versionCode": 59, "versionName": "1.29.2"}]}))
            with self.assertRaises(release_tool.ReleaseError):
                release_tool.verify_build_identity(release_tool.Version("1.30.0", 60), manifest, metadata)

    @mock.patch.object(release_tool, "version_from_tag")
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "git_ref_exists")
    def test_history_rejects_duplicate_tag_and_code(self, ref_exists, run, from_tag):
        config = {"tagPrefix": "v"}
        ref_exists.return_value = True
        with self.assertRaises(release_tool.ReleaseError):
            release_tool.validate_history(release_tool.Version("1.31.0", 61), config)
        ref_exists.return_value = False
        run.return_value = "v1.30.0"
        from_tag.return_value = release_tool.Version("1.30.0", 61)
        with self.assertRaises(release_tool.ReleaseError):
            release_tool.validate_history(release_tool.Version("1.31.0", 61), config)

    @mock.patch.object(release_tool.subprocess, "run")
    @mock.patch.object(release_tool, "current_branch")
    def test_branch_validation_rejects_incorrect_ancestry(self, branch, process):
        branch.return_value = "release/1.31.0"
        process.return_value = SimpleNamespace(returncode=1)
        config = {"branches": {"development": "dev", "stable": "master", "releasePrefix": "release/", "hotfixPrefix": "hotfix/"}}
        with self.assertRaises(release_tool.ReleaseError):
            release_tool.validate_branch(release_tool.Version("1.31.0", 61), config)

    @mock.patch.object(release_tool, "validate_branch")
    @mock.patch.object(release_tool, "validate_changelogs")
    @mock.patch.object(release_tool, "validate_history")
    @mock.patch.object(release_tool, "read_version")
    @mock.patch.object(release_tool, "load_config")
    def test_validate_passes_explicit_mode_as_keyword(
        self, config, version, history, notes, branch
    ):
        config.return_value = {}
        version.return_value = release_tool.Version("1.31.0", 61)
        args = SimpleNamespace(
            allow_existing_tag=False, skip_branch=False, mode="release",
            check_play=False, service_account=None,
        )

        release_tool.validate(args)

        branch.assert_called_once_with(version.return_value, config.return_value, mode="release")

    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "validate_changelogs")
    @mock.patch.object(release_tool, "validate_history")
    @mock.patch.object(release_tool, "read_version")
    @mock.patch.object(release_tool, "load_config")
    def test_protected_validation_passes_code_to_fastlane(self, config, version, history, notes, run):
        config.return_value = {}
        version.return_value = release_tool.Version("1.31.0", 61)
        args = SimpleNamespace(
            allow_existing_tag=False, skip_branch=True, mode=None,
            check_play=True, service_account="service.json",
        )
        release_tool.validate(args)
        command = run.call_args.args[0]
        self.assertIn("validate_play_version_code", command)
        self.assertIn("version_code:61", command)

    @mock.patch.object(release_tool, "git_ref_exists", return_value=False)
    @mock.patch.object(release_tool, "git_is_ancestor", return_value=True)
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_resolves_release_and_hotfix_merge_candidates(
        self, read_version, run, is_ancestor, ref_exists
    ):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        run.side_effect = lambda command, check=True: (
            "commit" if command[1:3] == ["cat-file", "-t"]
            else "abc123 parent-one parent-two"
        )
        config = self.candidate_config()

        for mode, branch in (
            ("release", "release/1.31.2"),
            ("hotfix", "hotfix/1.31.2"),
        ):
            with self.subTest(mode=mode):
                candidate = release_tool.resolve_release_candidate(
                    head_branch=branch,
                    base_branch="master",
                    merge_commit="abc123",
                    merged=True,
                    config=config,
                    stable_ref="origin/master",
                )
                self.assertEqual(mode, candidate.mode)
                self.assertEqual("v1.31.2", candidate.tag)
                self.assertEqual(63, candidate.version.code)
        is_ancestor.assert_called_with("abc123", "origin/master")

    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_rejects_closed_but_unmerged_candidate(self, read_version):
        with self.assertRaisesRegex(release_tool.ReleaseError, "without being merged"):
            release_tool.resolve_release_candidate(
                head_branch="release/1.31.2",
                base_branch="master",
                merge_commit="abc123",
                merged=False,
                config=self.candidate_config(),
                stable_ref="origin/master",
            )
        read_version.assert_not_called()

    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_rejects_candidate_branch_version_mismatch(self, read_version):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        with self.assertRaisesRegex(release_tool.ReleaseError, "does not match"):
            release_tool.resolve_release_candidate(
                head_branch="release/1.31.3",
                base_branch="master",
                merge_commit="abc123",
                merged=True,
                config=self.candidate_config(),
                stable_ref="origin/master",
            )

    @mock.patch.object(release_tool, "git_ref_exists", return_value=False)
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_rejects_non_merge_candidate(self, read_version, run, ref_exists):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        run.side_effect = ["commit", "abc123 one-parent"]
        with self.assertRaisesRegex(release_tool.ReleaseError, "not a merge commit"):
            release_tool.resolve_release_candidate(
                head_branch="release/1.31.2",
                base_branch="master",
                merge_commit="abc123",
                merged=True,
                config=self.candidate_config(),
                stable_ref="origin/master",
            )

    @mock.patch.object(release_tool, "git_ref_exists", return_value=False)
    @mock.patch.object(release_tool, "git_is_ancestor", return_value=True)
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_accepts_candidate_behind_advanced_master(
        self, read_version, run, is_ancestor, ref_exists
    ):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        run.side_effect = ["commit", "abc123 parent-one parent-two"]
        candidate = release_tool.resolve_release_candidate(
            head_branch="release/1.31.2",
            base_branch="master",
            merge_commit="abc123",
            merged=True,
            config=self.candidate_config(),
            stable_ref="origin/master",
        )
        self.assertEqual("abc123", candidate.merge_commit)
        is_ancestor.assert_called_once_with("abc123", "origin/master")

    @mock.patch.object(release_tool, "git_ref_exists", return_value=False)
    @mock.patch.object(release_tool, "git_is_ancestor", return_value=False)
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_rejects_candidate_divergent_from_master(
        self, read_version, run, is_ancestor, ref_exists
    ):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        run.side_effect = ["commit", "abc123 parent-one parent-two"]
        with self.assertRaisesRegex(release_tool.ReleaseError, "not contained"):
            release_tool.resolve_release_candidate(
                head_branch="release/1.31.2",
                base_branch="master",
                merge_commit="abc123",
                merged=True,
                config=self.candidate_config(),
                stable_ref="origin/master",
            )

    @mock.patch.object(release_tool, "git_ref_exists", return_value=True)
    @mock.patch.object(release_tool, "git_is_ancestor", return_value=True)
    @mock.patch.object(release_tool, "run")
    @mock.patch.object(release_tool, "read_version_from_ref")
    def test_rejects_candidate_with_existing_tag(
        self, read_version, run, is_ancestor, ref_exists
    ):
        read_version.return_value = release_tool.Version("1.31.2", 63)
        run.side_effect = ["commit", "abc123 parent-one parent-two"]
        with self.assertRaisesRegex(release_tool.ReleaseError, "Tag already exists"):
            release_tool.resolve_release_candidate(
                head_branch="release/1.31.2",
                base_branch="master",
                merge_commit="abc123",
                merged=True,
                config=self.candidate_config(),
                stable_ref="origin/master",
            )

    @staticmethod
    def candidate_config():
        return {
            "tagPrefix": "v",
            "branches": {
                "development": "dev",
                "stable": "master",
                "releasePrefix": "release/",
                "hotfixPrefix": "hotfix/",
            },
        }


if __name__ == "__main__":
    unittest.main()
