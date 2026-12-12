import pytest

from app.config import Settings


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgres://u:p@localhost:5432/db", "postgresql+psycopg://u:p@localhost:5432/db"),
        ("postgresql://u:p@localhost:5432/db", "postgresql+psycopg://u:p@localhost:5432/db"),
        ("postgresql+psycopg://u:p@localhost:5432/db", "postgresql+psycopg://u:p@localhost:5432/db"),
    ],
)
def test_TC_A14_database_url_is_rewritten_to_psycopg(given, expected):
    assert Settings(database_url=given).database_url == expected


def test_TC_A14_contract_addresses_default_empty_and_start_block():
    settings = Settings(_env_file=None, database_url="postgresql+psycopg://x/y")
    assert settings.contract_addresses == {}
    assert settings.start_block == 0
