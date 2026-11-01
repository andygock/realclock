#!/bin/bash

set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

# Check prerequisites before changing the checkout or resolving a PM2 process.
for tool in git node pnpm pm2; do
    if ! command -v "$tool" > /dev/null 2>&1; then
        echo "Error: $tool is not installed" >&2
        exit 1
    fi
done

# Check if we're in a git repository
if ! git rev-parse --git-dir > /dev/null 2>&1; then
    echo "Error: Not in a git repository" >&2
    exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
    echo "Error: Commit or stash local changes before updating" >&2
    exit 1
fi

# Resolve the PM2 working directory rather than guessing from the folder name.
# PROJECT_NAME can disambiguate multiple applications using the same checkout.
PROJECT_NAME=$(node <<'NODE'
const { execFileSync } = require("node:child_process");
const { realpathSync } = require("node:fs");

try {
  const processes = JSON.parse(execFileSync("pm2", ["jlist"], { encoding: "utf8" }));
  const cwd = realpathSync(process.cwd());
  const requestedName = process.env.PROJECT_NAME;
  const usesCheckout = (proc) => {
    try {
      return realpathSync(proc.pm2_env?.pm_cwd) === cwd;
    } catch {
      return false;
    }
  };
  const matches = processes.filter(
    (proc) => usesCheckout(proc) && (!requestedName || proc.name === requestedName)
  );
  const names = [...new Set(matches.map((proc) => proc.name))];

  if (names.length !== 1) {
    throw new Error("Expected one PM2 application for this checkout; set PROJECT_NAME explicitly.");
  }
  const name = names[0];
  if (processes.some((proc) => proc.name === name && !usesCheckout(proc))) {
    throw new Error("The PM2 name is also used by another checkout; assign unique names first.");
  }
  console.log(name);
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
NODE
)

echo "Updating project: $PROJECT_NAME"

# Pull changes without creating an unexpected merge commit.
echo "Pulling latest changes..."
git pull --ff-only origin master

# Install the reviewed dependency resolutions without rewriting the lockfile.
echo "Installing dependencies..."
pnpm install --frozen-lockfile

# Restart pm2 process only after the checkout and dependencies are ready.
echo "Restarting pm2 process: $PROJECT_NAME"
pm2 restart "$PROJECT_NAME"

echo "Update completed successfully"
