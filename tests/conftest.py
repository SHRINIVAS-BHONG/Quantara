import pytest

from quantara.analytics.build import build
from quantara.config import Settings
from synthetic import Industry


@pytest.fixture(scope="session")
def published(tmp_path_factory):
    """Settings for a snapshot built by the real pipeline from the synthetic industry."""
    settings = Settings(QUANTARA_DATA_DIR=tmp_path_factory.mktemp("data"), _env_file=None)
    Industry().write(settings.nav_dir, settings.names_file)
    build(settings)
    return settings
