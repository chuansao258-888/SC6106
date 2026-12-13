from pathlib import Path

from alembic.config import Config
from sqlalchemy import text

from alembic import command
from app.db import engine


def _config() -> Config:
    return Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))


def test_MR_B01_multi_role_migration_downgrade_then_upgrade():
    config = _config()
    command.downgrade(config, "0002_projection")
    command.upgrade(config, "head")


def test_SS_B05_profiles_migration_up_down_up():
    config = _config()

    def tables() -> set[str]:
        with engine.connect() as conn:
            return {r[0] for r in conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'"))}

    def unique_index_is_partial() -> bool:
        with engine.connect() as conn:
            definition = conn.execute(
                text("SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_participants_uen_role'")
            ).scalar_one()
        return "WHERE" in definition

    assert "profiles" in tables() and unique_index_is_partial()
    command.downgrade(config, "0003_multi_role")
    assert "profiles" not in tables() and not unique_index_is_partial()
    command.upgrade(config, "head")
    assert "profiles" in tables() and unique_index_is_partial()


def test_SS_B05_profiles_migration_backfills_existing_participants():
    config = _config()
    command.downgrade(config, "0003_multi_role")
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO participants (address, role, uen, uen_hash, name, active) VALUES "
                    "('0xaa', 'supplier', '201912345A', '0x01', 'Acme', true), "
                    "('0xaa', 'buyer', '201912345A', '0x01', 'Acme', true)"
                )
            )
        command.upgrade(config, "head")
        with engine.connect() as conn:
            rows = conn.execute(text("SELECT address, kind, name, uen, uen_hash FROM profiles")).all()
        assert [tuple(r) for r in rows] == [("0xaa", "company", "Acme", "201912345A", "0x01")]
    finally:
        with engine.begin() as conn:
            conn.execute(text("TRUNCATE participants, profiles CASCADE"))
