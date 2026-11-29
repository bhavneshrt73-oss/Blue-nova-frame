import os

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

DATA_DIR = os.environ.get("DATA_DIR", "/data")
os.makedirs(DATA_DIR, exist_ok=True)

DATABASE_URL = os.environ.get("DATABASE_URL", f"sqlite:///{os.path.join(DATA_DIR, 'app.db')}")
_is_sqlite = DATABASE_URL.startswith("sqlite")

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if _is_sqlite else {},
    future=True,
)


if _is_sqlite:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - infra
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=8000")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


Base = declarative_base()
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False, future=True)


# Columns added after the first schema shipped. create_all() never alters an
# existing table, so these are applied in place without touching stored rows.
_ADDED_COLUMNS = {
    "projects": {
        "in_point": "FLOAT DEFAULT 0",
        "out_point": "FLOAT",
        "markers": "JSON",
    },
    "tracks": {
        "visible": "BOOLEAN DEFAULT 1",
        "enabled": "BOOLEAN DEFAULT 1",
        "locked": "BOOLEAN DEFAULT 0",
        "muted": "BOOLEAN DEFAULT 0",
        "solo": "BOOLEAN DEFAULT 0",
        "opacity": "FLOAT DEFAULT 1",
        "blend_mode": "VARCHAR DEFAULT 'normal'",
        "volume": "FLOAT DEFAULT 1",
        "height": "INTEGER DEFAULT 58",
    },
    "clips": {
        "pan": "FLOAT DEFAULT 0",
        "fade_in": "FLOAT DEFAULT 0",
        "fade_out": "FLOAT DEFAULT 0",
        "reverse": "BOOLEAN DEFAULT 0",
        "enabled": "BOOLEAN DEFAULT 1",
        "locked": "BOOLEAN DEFAULT 0",
        "transform": "JSON",
        "effects": "JSON",
        "keyframes": "JSON",
        "transition": "JSON",
    },
}


def ensure_schema() -> None:
    """Create missing tables and add engine columns to an existing database."""
    Base.metadata.create_all(bind=engine)
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.begin() as connection:
        for table, columns in _ADDED_COLUMNS.items():
            if table not in existing_tables:
                continue
            present = {column["name"] for column in inspector.get_columns(table)}
            for name, ddl in columns.items():
                if name not in present:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
