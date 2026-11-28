import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
python = str(Path("C:/Users/karan/AppData/Local/Programs/Python/Python312/python.exe"))
if not Path(python).exists():
    python = sys.executable

backend = subprocess.Popen(
    [python, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "8000"],
    cwd=ROOT,
)
frontend = subprocess.Popen(["npm", "run", "start:next", "--", "-H", "127.0.0.1"], cwd=ROOT)

try:
    frontend.wait()
finally:
    backend.terminate()
    backend.wait(timeout=10)
