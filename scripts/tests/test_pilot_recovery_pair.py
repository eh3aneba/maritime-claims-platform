"""Synthetic, offline regressions for Pilot DB/Evidence integrity pairing.

These tests do not claim a completed production restore or cross-store snapshot.
"""
from __future__ import annotations

from io import BytesIO
import hashlib
import os
import json
import os
import stat
from pathlib import Path
from types import SimpleNamespace
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pilot_recovery_pair import (  # noqa: E402
    MAX_RECORD_BYTES, RecoveryEvidenceError, check_record, main, observe,
    _digest, _evidence_identity, _read_integrity_sidecar, _read_private_record,
)

SHA = "a" * 40
OTHER_SHA = "b" * 40


def fixtures(root: Path) -> tuple[Path, Path]:
    dump = root / "synthetic.dump"
    dump.write_bytes(b"PGDMP synthetic controlled bytes\n")
    digest = hashlib.sha256(dump.read_bytes()).hexdigest()
    Path(str(dump) + ".sha256").write_text(digest + "  synthetic.dump\n")
    Path(str(dump) + ".meta").write_text(
        "format=mcri-postgres-backup-v1\n"
        "created_at_utc=2026-10-10T03:00:00Z\n"
        "database=synthetic_pilot\n"
        f"git_sha={SHA}\n"
        "alembic_heads=0224_obs_refresh_recovery_anchor\n"
        "dump_file=synthetic.dump\n"
        f"dump_sha256={digest}\n"
    )
    archive = root / "evidence.tar"
    with tarfile.open(archive, mode="w") as tf:
        data = b"synthetic-only-evidence"
        item = tarfile.TarInfo("documents/a.pdf")
        item.size = len(data)
        tf.addfile(item, BytesIO(data))
    return dump, archive


class PilotRecoveryPairTests(unittest.TestCase):
    def test_creates_digest_bound_but_explicitly_no_go_record(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            record = observe(
                db_dump=dump, evidence_archive=archive,
                release_sha=SHA, quiescence_ref="change-20261010-001",
            )
            self.assertTrue(record["artifact_integrity_bound"])
            self.assertIs(record["same_recovery_point_verified"], False)
            self.assertIs(record["restore_drill_verified"], False)
            self.assertIs(record["pilot_authorized"], False)
            self.assertEqual(record["evidence"]["entry_count"], 1)
            self.assertEqual(record["release_sha"], SHA)
            self.assertEqual(record["evidence"]["archive_sha256"],
                hashlib.sha256(archive.read_bytes()).hexdigest())
            check_record(record, record, SHA)

    def test_record_flags_reject_json_numeric_bool_aliases(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            actual = observe(
                db_dump=dump, evidence_archive=archive,
                release_sha=SHA, quiescence_ref="change-001",
            )
            check_record(actual, actual, SHA)
            for key in (
                "artifact_integrity_bound", "same_recovery_point_verified",
                "restore_drill_verified", "pilot_authorized",
            ):
                with self.subTest(key=key):
                    tampered = json.loads(json.dumps(actual))
                    tampered[key] = int(actual[key])
                    with self.assertRaisesRegex(
                        RecoveryEvidenceError, "recovery binding differs"
                    ):
                        check_record(tampered, actual, SHA)

    def test_record_nested_evidence_numeric_types_are_exact(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            actual = observe(
                db_dump=dump, evidence_archive=archive,
                release_sha=SHA, quiescence_ref="change-001",
            )
            for key, wrong in (
                ("entry_count", True),
                ("entry_count", 1.0),
                ("declared_regular_file_bytes", 23.0),
            ):
                with self.subTest(key=key, wrong=wrong):
                    tampered = json.loads(json.dumps(actual))
                    tampered["evidence"][key] = wrong
                    with self.assertRaisesRegex(
                        RecoveryEvidenceError, "recovery binding differs"
                    ):
                        check_record(tampered, actual, SHA)

    def test_db_sidecar_tamper_and_wrong_release_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            dump.write_bytes(b"tampered")
            with self.assertRaisesRegex(RecoveryEvidenceError, "checksum mismatch"):
                observe(db_dump=dump, evidence_archive=archive, release_sha=SHA,
                        quiescence_ref="change-001")
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            with self.assertRaisesRegex(RecoveryEvidenceError, "release or digest"):
                observe(db_dump=dump, evidence_archive=archive,
                        release_sha=OTHER_SHA, quiescence_ref="change-001")

    def test_dump_mutation_during_hash_is_rejected(self):
        # Deliberately write to the same inode after the first hash chunk.
        # The verifier must detect that hash input was not stable.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            sha256_original = hashlib.sha256
            mutated = []

            class MutatingDigest:
                def __init__(self):
                    self._real = sha256_original()

                def update(self, data):
                    if not mutated:
                        with dump.open("ab") as target:
                            target.write(b"synthetic-concurrent-tamper")
                        mutated.append(True)
                    self._real.update(data)

                def hexdigest(self):
                    return self._real.hexdigest()

            with patch(
                "pilot_recovery_pair.hashlib.sha256",
                side_effect=lambda *args, **kwargs: MutatingDigest(),
            ):
                with self.assertRaisesRegex(
                    RecoveryEvidenceError, "PostgreSQL dump changed during verification"
                ):
                    observe(
                        db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001",
                    )
            self.assertEqual(mutated, [True])

    def test_dump_path_symlink_and_fifo_are_rejected_without_blocking(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            original = root / "original.dump"
            dump.rename(original)
            try:
                dump.symlink_to(original)
            except (NotImplementedError, OSError):
                self.skipTest("symlinks unavailable")
            with self.assertRaises(RecoveryEvidenceError):
                observe(
                    db_dump=dump, evidence_archive=archive,
                    release_sha=SHA, quiescence_ref="change-001",
                )
            dump.unlink()
            if hasattr(os, "mkfifo"):
                os.mkfifo(dump, 0o600)
                with self.assertRaises(RecoveryEvidenceError):
                    observe(
                        db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001",
                    )

    def test_db_integrity_sidecar_symlink_is_rejected(self):
        for suffix in (".sha256", ".meta"):
            with self.subTest(suffix=suffix), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                dump, archive = fixtures(root)
                sidecar = Path(str(dump) + suffix)
                target = root / ("external-owned" + suffix)
                target.write_bytes(sidecar.read_bytes())
                sidecar.unlink()
                try:
                    sidecar.symlink_to(target)
                except (OSError, NotImplementedError):
                    self.skipTest("symlinks unavailable")
                with self.assertRaisesRegex(
                    RecoveryEvidenceError, "integrity sidecars unavailable"
                ):
                    observe(
                        db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001",
                    )
                self.assertTrue(sidecar.is_symlink())
                self.assertEqual(target.read_bytes(), sidecar.read_bytes())

    def test_integrity_sidecar_size_limit_is_enforced_before_full_read(self):
        for suffix, limit in ((".sha256", 256), (".meta", 8192)):
            with self.subTest(suffix=suffix), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                dump, archive = fixtures(root)
                sidecar = Path(str(dump) + suffix)
                sidecar.write_bytes(b"x" * (limit + 1))
                with self.assertRaisesRegex(
                    RecoveryEvidenceError, "oversized PostgreSQL metadata sidecar"
                ):
                    observe(
                        db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001",
                    )

    def test_sidecar_fifo_is_rejected_without_hanging(self):
        if not hasattr(os, "mkfifo"):
            self.skipTest("FIFO unavailable")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            meta = Path(str(dump) + ".meta")
            meta.unlink()
            os.mkfifo(meta, 0o600)
            with self.assertRaisesRegex(
                RecoveryEvidenceError, "PostgreSQL integrity sidecars unavailable"
            ):
                observe(
                    db_dump=dump, evidence_archive=archive,
                    release_sha=SHA, quiescence_ref="change-001",
                )

    @unittest.skipUnless(
        hasattr(os, "O_NOFOLLOW") and hasattr(os, "symlink"),
        "atomic no-follow open requires POSIX",
    )
    def test_sidecar_symlink_swap_at_open_is_rejected(self):
        # A sidecar that is regular at the pathname check must not be
        # replaceable by a symlink immediately before the actual open.
        for suffix in (".sha256", ".meta"):
            with self.subTest(suffix=suffix), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                dump, archive = fixtures(root)
                sidecar = Path(str(dump) + suffix)
                target = root / ("original" + suffix)
                sidecar.rename(target)
                sidecar.write_bytes(target.read_bytes())
                real_open = os.open
                swapped = []

                def replace_before_open(path, flags, *args, **kwargs):
                    if os.fspath(path) == os.fspath(sidecar) and not swapped:
                        sidecar.unlink()
                        sidecar.symlink_to(target)
                        swapped.append(True)
                    return real_open(path, flags, *args, **kwargs)

                with patch("pilot_recovery_pair.os.open", side_effect=replace_before_open):
                    with self.assertRaisesRegex(
                        RecoveryEvidenceError, "PostgreSQL integrity sidecars unavailable"
                    ):
                        observe(
                            db_dump=dump, evidence_archive=archive,
                            release_sha=SHA, quiescence_ref="change-001",
                        )
                self.assertEqual(swapped, [True])
                self.assertTrue(sidecar.is_symlink())

    def test_non_utf8_integrity_sidecar_fails_closed(self):
        for suffix in (".sha256", ".meta"):
            with self.subTest(suffix=suffix), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                dump, archive = fixtures(root)
                Path(str(dump) + suffix).write_bytes(bytes((255,)) * 4)
                with self.assertRaisesRegex(
                    RecoveryEvidenceError, "PostgreSQL integrity sidecars unavailable"
                ):
                    observe(
                        db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001",
                    )

    def test_evidence_file_mutation_rejected_on_verify(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            record = observe(db_dump=dump, evidence_archive=archive,
                             release_sha=SHA, quiescence_ref="change-001")
            with tarfile.open(archive, "w") as tf:
                data = b"new"
                item = tarfile.TarInfo("documents/a.pdf")
                item.size = len(data)
                tf.addfile(item, BytesIO(data))
            current = observe(db_dump=dump, evidence_archive=archive,
                              release_sha=SHA, quiescence_ref="change-001")
            with self.assertRaisesRegex(RecoveryEvidenceError, "binding differs"):
                check_record(record, current, SHA)

    def test_path_replacement_between_evidence_hash_and_tar_parse_is_rejected(self):
        """A substituted pathname is not eligible for recovery identity binding."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            prior_digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            replacement = root / "replacement.tar"
            with tarfile.open(replacement, "w") as writer:
                for name in ("documents/a.pdf", "documents/b.pdf"):
                    item = tarfile.TarInfo(name)
                    item.size = 2
                    writer.addfile(item, BytesIO(b"ok"))

            original_open = tarfile.open
            calls = []

            blocked = []

            def race_at_tar_parse(*args, **kwargs):
                calls.append(True)
                self.assertIsNotNone(
                    kwargs.get("fileobj"),
                    "Evidence TAR must be parsed from its hashed file descriptor",
                )
                try:
                    os.replace(replacement, archive)
                except PermissionError as exc:
                    if os.name == "nt" and exc.winerror in (5, 32):
                        blocked.append(exc.winerror)
                    raise
                return original_open(*args, **kwargs)

            with patch("pilot_recovery_pair.tarfile.open", side_effect=race_at_tar_parse):
                with self.assertRaises(RecoveryEvidenceError) as caught:
                    observe(
                        db_dump=dump, evidence_archive=archive, release_sha=SHA,
                        quiescence_ref="change-001",
                    )
            self.assertEqual(len(calls), 1)
            if blocked:
                self.assertEqual(str(caught.exception), "Evidence archive could not be parsed safely")
                self.assertEqual(hashlib.sha256(archive.read_bytes()).hexdigest(), prior_digest)
                self.assertTrue(replacement.exists())
                # A successful replacement after close distinguishes sharing
                # denial from a fixture with no write access to this directory.
                os.replace(replacement, archive)
            else:
                self.assertEqual(str(caught.exception), "Evidence archive changed during verification")
            self.assertNotEqual(hashlib.sha256(archive.read_bytes()).hexdigest(), prior_digest)

    def test_inplace_archive_mutation_during_parse_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            replacement = root / "replacement.tar"
            with tarfile.open(replacement, "w") as writer:
                data = b"changed"
                entry = tarfile.TarInfo("documents/changed.pdf")
                entry.size = len(data)
                writer.addfile(entry, BytesIO(data))
            other_bytes = replacement.read_bytes()
            original_open = tarfile.open

            def overwrite_during_parse(*args, **kwargs):
                # Same file/inode: the before/after stat guard must also fail.
                archive.write_bytes(other_bytes)
                return original_open(*args, **kwargs)

            with patch("pilot_recovery_pair.tarfile.open", side_effect=overwrite_during_parse):
                with self.assertRaisesRegex(
                    RecoveryEvidenceError, "Evidence archive changed during verification"
                ):
                    observe(
                        db_dump=dump, evidence_archive=archive, release_sha=SHA,
                        quiescence_ref="change-001",
                    )

    def test_outer_evidence_archive_symlink_and_fifo_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            original = root / "original.tar"
            archive.rename(original)
            try:
                archive.symlink_to(original)
            except (OSError, NotImplementedError):
                self.skipTest("symlinks unavailable")
            with self.assertRaisesRegex(RecoveryEvidenceError, "unsafe Evidence archive file"):
                observe(
                    db_dump=dump, evidence_archive=archive, release_sha=SHA,
                    quiescence_ref="change-001",
                )
            archive.unlink()
            if hasattr(os, "mkfifo"):
                os.mkfifo(archive, 0o600)
                with self.assertRaisesRegex(RecoveryEvidenceError, "unsafe Evidence archive file"):
                    observe(
                        db_dump=dump, evidence_archive=archive, release_sha=SHA,
                        quiescence_ref="change-001",
                    )

    def test_archive_rejects_traversal_links_duplicates_and_special(self):
        for name, kind in (
            ("../outside", "file"), ("/etc/passwd", "file"),
            ("evidence\\escape", "file"), ("evidence/link", "symlink"),
            ("evidence/device", "char"),
        ):
            with self.subTest(name=name, kind=kind), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                dump, archive = fixtures(root)
                with tarfile.open(archive, "w") as tf:
                    item = tarfile.TarInfo(name)
                    if kind == "symlink":
                        item.type = tarfile.SYMTYPE
                        item.linkname = "../../etc/passwd"
                    elif kind == "char":
                        item.type = tarfile.CHRTYPE
                    else:
                        item.size = 1
                    tf.addfile(item, BytesIO(b"x") if item.size else None)
                with self.assertRaises(RecoveryEvidenceError):
                    observe(db_dump=dump, evidence_archive=archive,
                            release_sha=SHA, quiescence_ref="change-001")
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            with tarfile.open(archive, "w") as tf:
                for _ in range(2):
                    item = tarfile.TarInfo("duplicate.txt")
                    item.size = 1
                    tf.addfile(item, BytesIO(b"x"))
            with self.assertRaisesRegex(RecoveryEvidenceError, "duplicate"):
                observe(db_dump=dump, evidence_archive=archive,
                        release_sha=SHA, quiescence_ref="change-001")

    def test_unsafe_quiescence_reference_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            for bad in ("", "../secret", "https://customer/", "x", "secret space"):
                with self.subTest(ref=bad), self.assertRaises(RecoveryEvidenceError):
                    observe(db_dump=dump, evidence_archive=archive,
                            release_sha=SHA, quiescence_ref=bad)

    @staticmethod
    def _commands(dump: Path, archive: Path, output: Path) -> tuple[list[str], list[str]]:
        shared = ["--db-dump", str(dump), "--evidence-archive", str(archive),
                  "--release-sha", SHA]
        return (
            ["create", *shared, "--quiescence-ref", "change-001",
             "--output", str(output)],
            ["verify", *shared, "--manifest", str(output)],
        )

    @unittest.skipUnless(os.name == "posix", "POSIX private-file permissions")
    def test_pair_manifest_is_mode_0600_under_permissive_umask(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            output = Path(tmp) / "pair.json"
            create, verify = self._commands(dump, archive, output)
            previous = os.umask(0)
            try:
                self.assertEqual(main(create), 0)
            finally:
                os.umask(previous)
            self.assertEqual(stat.S_IMODE(output.stat().st_mode), 0o600)
            self.assertEqual(main(verify), 0)

    @unittest.skipUnless(os.name == "posix", "POSIX private-file permissions")
    def test_public_pair_manifest_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            output = Path(tmp) / "pair.json"
            create, verify = self._commands(dump, archive, output)
            self.assertEqual(main(create), 0)
            for permissions in (0o644, 0o640):
                output.chmod(permissions)
                self.assertEqual(main(verify), 2)
            output.chmod(0o600)
            self.assertEqual(main(verify), 0)

    def test_private_pair_manifest_changes_during_read_fail_closed(self):
        # Exercise the second fstat on the SAME opened descriptor. A writer
        # changing bytes or permissions between read and parse is not a
        # trustworthy operator evidence snapshot.
        with tempfile.TemporaryDirectory() as tmp:
            dump, archive = fixtures(Path(tmp))
            path = Path(tmp) / "recovery-record.json"
            create, _ = self._commands(dump, archive, path)
            self.assertEqual(main(create), 0)

            pristine = path.read_bytes()
            original_fstat = os.fstat
            for change in ("append", "permissions"):
                with self.subTest(change=change):
                    path.chmod(0o600)
                    path.write_bytes(pristine)
                    json.loads(path.read_bytes())
                    calls = []

                    def mutate_before_post_read_fstat(fd):
                        calls.append(1)
                        if len(calls) == 2:
                            if change == "append":
                                write_fd = os.open(path, os.O_WRONLY | os.O_APPEND)
                                try:
                                    os.write(write_fd, b"synthetic-change")
                                finally:
                                    os.close(write_fd)
                            else:
                                # Windows chmod toggles read-only, not NTFS ACLs.
                                path.chmod(0o400 if os.name == "nt" else 0o644)
                        return original_fstat(fd)

                    try:
                        with patch(
                            "pilot_recovery_pair.os.fstat",
                            side_effect=mutate_before_post_read_fstat,
                        ):
                            with self.assertRaisesRegex(
                                RecoveryEvidenceError,
                                "recovery record changed during verification",
                            ):
                                from pilot_recovery_pair import _read_private_record
                                _read_private_record(path)
                        self.assertEqual(len(calls), 2)
                    finally:
                        path.chmod(0o600)

    def test_artifact_readers_reject_incomplete_bytes_with_stable_metadata(self):
        """An intact-looking JSON or TAR must not pass a truncated read."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            manifest = root / "pair.json"
            create, _ = self._commands(dump, archive, manifest)
            self.assertEqual(main(create), 0)
            checks = (
                ("dump", lambda: _digest(dump),
                 "PostgreSQL dump changed during verification"),
                ("checksum", lambda: _read_integrity_sidecar(
                    Path(str(dump) + ".sha256"), 1024),
                 "PostgreSQL integrity sidecar changed during verification"),
                ("metadata", lambda: _read_integrity_sidecar(
                    Path(str(dump) + ".meta"), 4096),
                 "PostgreSQL integrity sidecar changed during verification"),
                ("archive", lambda: _evidence_identity(archive),
                 "Evidence archive changed during verification"),
                ("manifest", lambda: _read_private_record(manifest),
                 "recovery record changed during verification"),
            )
            native_fstat = os.fstat
            for label, reader, message in checks:
                with self.subTest(reader=label):
                    seen = [0]

                    def stable_but_inflated_file_length(fd):
                        metadata = native_fstat(fd)
                        seen[0] += 1
                        fields = {
                            name: getattr(metadata, name)
                            for name in (
                                "st_dev", "st_ino", "st_mode", "st_size",
                                "st_mtime_ns", "st_ctime_ns",
                            )
                        }
                        fields["st_size"] += 1
                        return SimpleNamespace(**fields)

                    with patch("pilot_recovery_pair.os.fstat",
                               side_effect=stable_but_inflated_file_length):
                        with self.assertRaises(RecoveryEvidenceError) as error:
                            reader()
                    self.assertEqual(str(error.exception), message)
                    self.assertEqual(seen[0], 2)
                    self.assertNotIn(str(root), str(error.exception))

    def test_recovery_artifact_readers_reject_postread_identity_drift(self):
        """Metadata substitution on a descriptor fails before record admission."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            manifest = root / "pair.json"
            create, _ = self._commands(dump, archive, manifest)
            self.assertEqual(main(create), 0)
            readers = (
                ("dump", lambda: _digest(dump),
                 "PostgreSQL dump changed during verification"),
                ("sidecar", lambda: _read_integrity_sidecar(
                    Path(str(dump) + ".meta"), 4096),
                 "PostgreSQL integrity sidecar changed during verification"),
                ("archive", lambda: _evidence_identity(archive),
                 "Evidence archive changed during verification"),
                ("manifest", lambda: _read_private_record(manifest),
                 "recovery record changed during verification"),
            )
            native_fstat = os.fstat
            for label, reader, message in readers:
                for field in ("st_dev", "st_ino", "st_mode"):
                    with self.subTest(reader=label, changed=field):
                        seen = [0]

                        def changed_after_read(fd):
                            metadata = native_fstat(fd)
                            seen[0] += 1
                            if seen[0] != 2:
                                return metadata
                            fields = {
                                name: getattr(metadata, name)
                                for name in (
                                    "st_dev", "st_ino", "st_mode", "st_size",
                                    "st_mtime_ns", "st_ctime_ns",
                                )
                            }
                            fields[field] += 1
                            return SimpleNamespace(**fields)

                        with patch("pilot_recovery_pair.os.fstat",
                                   side_effect=changed_after_read):
                            with self.assertRaises(RecoveryEvidenceError) as error:
                                reader()
                        self.assertEqual(str(error.exception), message)
                        self.assertEqual(seen[0], 2)

    def test_pair_manifest_symlink_and_fifo_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            original = root / "original.json"
            create, _ = self._commands(dump, archive, original)
            self.assertEqual(main(create), 0)
            target = root / "manifest-link.json"
            try:
                target.symlink_to(original)
            except (NotImplementedError, OSError):
                self.skipTest("symlinks unavailable")
            _, verify = self._commands(dump, archive, target)
            self.assertEqual(main(verify), 2)
            self.assertTrue(original.is_file())
            if hasattr(os, "mkfifo"):
                pipe = root / "record.pipe"
                os.mkfifo(pipe, 0o600)
                _, verify_pipe = self._commands(dump, archive, pipe)
                self.assertEqual(main(verify_pipe), 2)

    def test_pair_manifest_duplicate_keys_and_nonstandard_numbers_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            output = root / "pair.json"
            create, verify = self._commands(dump, archive, output)
            self.assertEqual(main(create), 0)
            original = output.read_text(encoding="utf-8")
            for altered in (
                original.replace(
                    '"pilot_authorized": false,',
                    '"pilot_authorized": false,\n  "pilot_authorized": false,',
                    1,
                ),
                original.replace(
                    '"entry_count": 1\n',
                    '"entry_count": 1,\n    "entry_count": 1\n',
                    1,
                ),
                original.replace('"entry_count": 1\n', '"entry_count": NaN\n', 1),
            ):
                with self.subTest(altered=altered != original):
                    self.assertNotEqual(altered, original)
                    output.write_text(altered, encoding="utf-8")
                    self.assertEqual(main(verify), 2)
            output.write_text(original, encoding="utf-8")
            self.assertEqual(main(verify), 0)

    def test_oversized_pair_manifest_fails_before_json_parse(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            output = root / "pair.json"
            create, verify = self._commands(dump, archive, output)
            self.assertEqual(main(create), 0)
            output.write_bytes(output.read_bytes() + b" " * (MAX_RECORD_BYTES + 1))
            self.assertEqual(main(verify), 2)

    def test_cli_exclusive_create_and_exact_content_reverify(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dump, archive = fixtures(root)
            output = root / "pair.json"
            create = ["create", "--db-dump", str(dump),
                      "--evidence-archive", str(archive), "--release-sha", SHA,
                      "--quiescence-ref", "change-001", "--output", str(output)]
            verify = ["verify", "--db-dump", str(dump),
                      "--evidence-archive", str(archive), "--release-sha", SHA,
                      "--manifest", str(output)]
            self.assertEqual(main(create), 0)
            prior = output.read_bytes()
            self.assertEqual(main(create), 2)
            self.assertEqual(output.read_bytes(), prior)
            self.assertEqual(main(verify), 0)
            supplied = json.loads(prior)
            supplied["pilot_authorized"] = True
            output.write_text(json.dumps(supplied))
            self.assertEqual(main(verify), 2)


if __name__ == "__main__":
    unittest.main()
