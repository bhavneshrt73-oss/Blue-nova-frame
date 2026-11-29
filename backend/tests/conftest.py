import os
import tempfile

os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="nova-test-")
os.environ["SKIP_SEED"] = "1"
