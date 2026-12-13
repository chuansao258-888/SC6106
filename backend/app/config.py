from functools import lru_cache

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://invoicechain:invoicechain@localhost:5432/invoicechain"
    rpc_url: str = "http://127.0.0.1:8545"
    chain_id: int = 11155111
    frontend_origin: str = "http://localhost:3000"
    jwt_secret: str = "change-me"
    jwt_ttl_minutes: int = 60
    contract_addresses: dict[str, str] = {}
    start_block: int = 0
    indexer_enabled: bool = True
    confirmations: int = 3
    indexer_poll_seconds: float = 10.0
    indexer_batch_blocks: int = 2000
    # SecretStr keeps the key out of repr(); empty disables the verification endpoint.
    verifier_private_key: SecretStr = SecretStr("")

    @field_validator("database_url")
    @classmethod
    def use_psycopg_driver(cls, url: str) -> str:
        # Render provides postgres:// or postgresql://; SQLAlchemy needs the psycopg3 dialect.
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()
