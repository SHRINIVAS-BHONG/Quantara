"""Runtime settings. Every field here is read by the code; see .env.example."""

from datetime import date
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    # Storage
    data_dir: Path = Field(Path("data"), alias="QUANTARA_DATA_DIR")

    # Sources. AMFI publishes no request limit, so the defaults are deliberately gentle.
    amfi_base_url: str = Field("https://portal.amfiindia.com", alias="AMFI_BASE_URL")
    names_base_url: str = Field("https://api.mfapi.in", alias="QUANTARA_NAMES_BASE_URL")
    requests_per_minute: int = Field(60, alias="QUANTARA_REQUESTS_PER_MINUTE", ge=1, le=240)
    max_concurrency: int = Field(4, alias="QUANTARA_MAX_CONCURRENCY", ge=1, le=8)
    since: date = Field(date(2006, 4, 1), alias="QUANTARA_SINCE")

    # Method
    min_months: int = Field(36, alias="QUANTARA_MIN_MONTHS", ge=24)

    # Service
    log_level: str = Field("INFO", alias="LOG_LEVEL")
    cors_origins: list[str] = Field(["http://localhost:5173"], alias="QUANTARA_CORS_ORIGINS")

    @property
    def nav_dir(self) -> Path:
        return self.data_dir / "nav"

    @property
    def names_file(self) -> Path:
        return self.data_dir / "names.json.gz"

    @property
    def snapshot_dir(self) -> Path:
        return self.data_dir / "snapshots"


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
