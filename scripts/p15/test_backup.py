import json
from pathlib import Path
from subprocess import CalledProcessError
from tempfile import TemporaryDirectory
import unittest

from backup import backup, check
from check_p15_joint import advance, populate, prepare
from drill_p09_backup import (EXERCISE_ENTRIES, FIXTURE_ISSUER, SESSION, claims, database,
                              event, gpg, gpg_home, owner_rows, push, sql, sql_json)


class BackupTest(unittest.TestCase):
    def test_first_review_on_second_release(self):
        with TemporaryDirectory() as tmp, gpg_home() as home, database('export', seed=False) as db:
            def cipher(mode, data):
                return gpg(home, mode, data=data)

            sql(db, owner_rows(SESSION) +
                f"INSERT INTO htn_private.auth_config(issuer) VALUES ('{FIXTURE_ISSUER}');")
            entries = json.loads(EXERCISE_ENTRIES.read_text())
            for version in (1, 2):
                self.assertEqual(sql(db, f"SELECT htn_private.build_content_release({sql_json(entries)});"), str(version))
            item = dict(event(1), contentVersion=2, memoryUnitId=entries[0]['questions'][0]['unitId'])
            self.assertEqual(json.loads(sql(db, claims(push(item))))['accepted'], [item['eventId']])
            check(backup(Path(tmp), db, cipher), cipher)

    def test_server_without_course_choice(self):
        with TemporaryDirectory() as tmp, gpg_home() as home, database('export') as db:
            def cipher(mode, data):
                return gpg(home, mode, data=data)

            version, _ = prepare(db, SESSION)
            populate(db, version)
            sql(db, 'DROP TABLE htn_private.course_choice;')
            check(backup(Path(tmp), db, cipher), cipher)

    def test_v1(self):
        self.roundtrip(False)

    def test_v2(self):
        self.roundtrip(True)

    def roundtrip(self, v2):
        with TemporaryDirectory() as tmp, gpg_home() as home, database('export') as db:
            def cipher(mode, data):
                return gpg(home, mode, data=data)

            version, _ = prepare(db, SESSION)
            if v2:
                # Replay the same questions through the v2 registration trigger.
                sql(db, f"""
                    INSERT INTO htn_private.content_v2_blob
                    SELECT 'pack', digest, convert_to(payload,'UTF8')
                    FROM htn_private.content_pack WHERE version={version};
                    INSERT INTO htn_private.content_v2_release
                    SELECT {version+1}, m, '[]', encode(sha256(convert_to(m::text,'UTF8')),'hex')
                    FROM (SELECT jsonb_build_object('fixture',false,'packs',
                        jsonb_build_array(jsonb_build_object('sha256',digest))) m
                        FROM htn_private.content_v2_blob) pack;
                """)
                version += 1
            populate(db, version)
            path = backup(Path(tmp), db, cipher)
            advance(db)
            check(path, cipher)
            with self.assertRaises(CalledProcessError):
                check(path, lambda mode, data: gpg(home, mode, data=data, passphrase='wrong-fixture'))


if __name__ == '__main__':
    unittest.main()
