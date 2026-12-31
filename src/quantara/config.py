"""Runtime settings. Every field here is read by the code; see .env.example."""

from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    # Storage
    data_dir: Path = Field(Path("data"), alias="QUANTARA_DATA_DIR")

    # Source. Manifold documents a limit of 500 requests per minute per IP.
    manifold_base_url: str = Field("https://api.manifold.markets/v0", alias="MANIFOLD_BASE_URL")
    requests_per_minute: int = Field(440, alias="QUANTARA_REQUESTS_PER_MINUTE", ge=1, le=500)
    max_concurrency: int = Field(16, alias="QUANTARA_MAX_CONCURRENCY", ge=1, le=64)
    since: datetime = Field(datetime(2025, 1, 1, tzinfo=UTC), alias="QUANTARA_SINCE")
    min_bettors: int = Field(20, alias="QUANTARA_MIN_BETTORS", ge=2)
    open_markets: int = Field(400, alias="QUANTARA_OPEN_MARKETS", ge=0)

    # Method
    min_lead_hours: float = Field(24.0, alias="QUANTARA_MIN_LEAD_HOURS", ge=0)
    min_markets: int = Field(20, alias="QUANTARA_MIN_MARKETS", ge=3)

    # Analyst (optional). Any OpenAI-compatible endpoint works; OpenRouter is the default.
    openrouter_api_key: SecretStr | None = Field(None, alias="OPENROUTER_API_KEY")
    openai_base_url: str = Field("https://openrouter.ai/api/v1", alias="OPENAI_BASE_URL")
    openai_model: str = Field("openai/gpt-4o-mini", alias="OPENAI_MODEL")
    openai_temperature: float = Field(0.0, alias="OPENAI_TEMPERATURE", ge=0, le=2)

    # Service
    log_level: str = Field("INFO", alias="LOG_LEVEL")
    cors_origins: list[str] = Field(["http://localhost:5173"], alias="QUANTARA_CORS_ORIGINS")

    @property
    def raw_db(self) -> Path:
        return self.data_dir / "raw.duckdb"

    @property
    def snapshot_dir(self) -> Path:
        return self.data_dir / "snapshots"

    @property
    def analyst_key(self) -> str | None:
        """The API key, treating the .env.example placeholder as unset."""
        if self.openrouter_api_key is None:
            return None
        key = self.openrouter_api_key.get_secret_value().strip()
        return None if not key or key.startswith("your_") else key


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
