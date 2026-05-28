from __future__ import annotations

import subprocess
from pathlib import Path


class ForgeQaService:
    def run(self, repo_path: Path) -> tuple[str, str]:
        repo_path = repo_path.expanduser().resolve()
        results: list[str] = []
        overall = "passed"

        backend_app = repo_path / "backend" / "app"
        if backend_app.exists():
            code, output = self._run(["python3", "-m", "compileall", str(backend_app)], repo_path)
            results.append(f"$ python3 -m compileall {backend_app}\n{output}")
            if code != 0:
                overall = "failed"

        package_json = repo_path / "frontend" / "package.json"
        node_modules = repo_path / "frontend" / "node_modules"
        if package_json.exists():
            if node_modules.exists():
                code, output = self._run(["npm", "run", "build"], repo_path / "frontend")
                results.append(f"$ npm run build\n{output}")
                if code != 0:
                    overall = "failed"
            else:
                results.append("Frontend dependencies are not installed, so npm-based QA was skipped.")

        if not results:
            results.append("No runnable QA commands were detected for this repo yet.")
            overall = "failed"

        return overall, "\n\n".join(results)

    def _run(self, cmd: list[str], cwd: Path) -> tuple[int, str]:
        process = subprocess.run(
            cmd,
            cwd=str(cwd),
            capture_output=True,
            text=True,
        )
        output = (process.stdout or "") + (process.stderr or "")
        return process.returncode, output.strip()


forge_qa_service = ForgeQaService()
