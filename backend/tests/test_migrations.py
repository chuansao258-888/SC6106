from pathlib import Path

from alembic.config import Config

from alembic import command


def test_MR_B01_multi_role_migration_downgrade_then_upgrade():
    backend_root = Path(__file__).resolve().parents[1]
    config = Config(str(backend_root / "alembic.ini"))
    command.downgrade(config, "-1")
    command.upgrade(config, "head")
