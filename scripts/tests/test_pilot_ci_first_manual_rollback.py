"""Fail-closed Web-source rollback admission and proof regression."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pilot_ci_first_manual_rollback as rollback
import pilot_ci_first_manual_fault_probe as fault

SHA = "a" * 40


class FirstManualRollbackTests(unittest.TestCase):
    def test_hosted_guard_precedes_git_and_docker(self):
        with patch.object(rollback, "admitted_source", return_value=False), \
             patch.object(rollback, "run") as runner:
            with self.assertRaises(rollback.RollbackError):
                rollback.validate_scope({"MCRI_CI_FIRST_MANUAL_ROLLBACK": "1"})
            runner.assert_not_called()

    def test_schema_build_guard_keeps_web_dependencies_and_dockerfile(self):
        with patch.object(rollback, "admitted_source", return_value=True), \
             patch.object(rollback, "run", side_effect=[SHA, rollback.BASE, ""]) as runner:
            self.assertEqual(rollback.validate_scope({"MCRI_CI_FIRST_MANUAL_ROLLBACK": "1"}), SHA)
            args = runner.call_args.args[0]
            for name in ("docker-compose.yml", "apps/api/alembic", "apps/api/Dockerfile",
                         "apps/api/requirements.lock", "apps/web", ":(exclude)apps/web/src/**"):
                self.assertIn(name, args)
        with patch.object(rollback, "admitted_source", return_value=True), \
             patch.object(rollback, "run", side_effect=[SHA, rollback.BASE, rollback.RollbackError("schema_and_shared_build_inputs_failed")]):
            with self.assertRaises(rollback.RollbackError):
                rollback.validate_scope({"MCRI_CI_FIRST_MANUAL_ROLLBACK": "1"})

    def test_web_source_change_requires_paired_proof(self):
        old = {"schema": "mcri-first-manual-synthetic-backend-rollback-v1",
               "web_source_unchanged": True, "web_image_recreated_and_matched": False,
               "previous_web_authenticated_read_verified": False}
        new = {"schema": "mcri-first-manual-synthetic-runtime-rollback-v2",
               "web_source_unchanged": False, "web_image_recreated_and_matched": True,
               "previous_web_authenticated_read_verified": True}
        with patch.object(rollback, "web_rollback_required", return_value=True):
            self.assertFalse(fault.rollback_proof_matches_scope(old, SHA))
            self.assertTrue(fault.rollback_proof_matches_scope(new, SHA))
            for key in ("web_image_recreated_and_matched", "previous_web_authenticated_read_verified"):
                self.assertFalse(fault.rollback_proof_matches_scope(new | {key: False}, SHA))
        with patch.object(rollback, "web_rollback_required", return_value=False):
            self.assertTrue(fault.rollback_proof_matches_scope(old, SHA))
            self.assertFalse(fault.rollback_proof_matches_scope(new, SHA))

    def test_source_comparison_is_not_a_build_guard_bypass(self):
        with patch.object(rollback, "run", return_value="apps/web/src/example.tsx") as runner:
            self.assertTrue(rollback.web_rollback_required(SHA))
            self.assertEqual(runner.call_args.args[0][-1], "apps/web/src")
        with patch.object(rollback, "run", return_value=""):
            self.assertFalse(rollback.web_rollback_required(SHA))


if __name__ == "__main__":
    unittest.main()
