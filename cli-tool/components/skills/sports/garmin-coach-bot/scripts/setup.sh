#!/usr/bin/env bash
# Setup script for Garmin Coach Bot
# Clones repo, creates venv, installs deps, prints config instructions

set -euo pipefail

REPO_URL="https://github.com/imolina29/conexion_garmin.git"
REPO_REMOTE_PATTERN="imolina29/conexion_garmin"
TARGET_DIR="${1:-garmin-coach-bot}"
IS_NEW_INSTALL=false

echo "=== Garmin Coach Bot Setup ==="
echo

# Clone or verify existing directory
if [ -d "$TARGET_DIR" ]; then
    if [ ! -f "$TARGET_DIR/bot.py" ] || [ ! -f "$TARGET_DIR/requirements.txt" ]; then
        echo "ERROR: Directory '$TARGET_DIR' exists but does not contain the Garmin Coach Bot."
        echo "Remove it or choose a different name: $0 <directory>"
        exit 1
    fi
    cd "$TARGET_DIR"
    if ! git remote get-url origin 2>/dev/null | grep -Eq "^https://github\.com/${REPO_REMOTE_PATTERN}(\.git)?$|^git@github\.com:${REPO_REMOTE_PATTERN}(\.git)?$"; then
        echo "ERROR: Directory '$TARGET_DIR' is a git repo but not the Garmin Coach Bot."
        echo "Remove it or choose a different name: ../$0 <directory>"
        exit 1
    fi
    echo "Directory '$TARGET_DIR' already exists. Updating..."
    if ! git pull --ff-only; then
        echo "WARNING: Could not update repository. Continuing with existing files."
    fi
else
    echo "Cloning repository..."
    git clone "$REPO_URL" "$TARGET_DIR"
    cd "$TARGET_DIR"
    IS_NEW_INSTALL=true
fi

# Python version check
PYTHON=""
for cmd in python3.13 python3 python; do
    if command -v "$cmd" &>/dev/null; then
        version=$("$cmd" --version 2>&1 | grep -oE '[0-9]+\.[0-9]+')
        major=$(echo "$version" | cut -d. -f1)
        minor=$(echo "$version" | cut -d. -f2)
        if [ "$major" -ge 3 ] && [ "$minor" -ge 13 ]; then
            PYTHON="$cmd"
            break
        fi
    fi
done

if [ -z "$PYTHON" ]; then
    echo "ERROR: Python 3.13+ is required but not found."
    echo "Install it from https://www.python.org/downloads/"
    exit 1
fi

echo "Using $PYTHON ($($PYTHON --version))"

# Virtual environment
if [ ! -d ".venv" ]; then
    echo "Creating virtual environment..."
    $PYTHON -m venv .venv
fi

echo "Installing dependencies..."
.venv/bin/pip install -q -r requirements.txt

echo
echo "Setup complete!"

if [ "$IS_NEW_INSTALL" = true ]; then
    ENCRYPTION_KEY=$(.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
    echo
    echo "GENERATED ENCRYPTION KEY (save this — you will need it):"
    echo
    echo "  $ENCRYPTION_KEY"
    echo
    echo "NEXT STEPS:"
    echo "  1. Copy the env example file and fill in your values"
    echo "  2. Create a Telegram bot via @BotFather and paste the token"
    echo "  3. Get a Gemini API key from https://aistudio.google.com/apikey"
    echo "  4. Fill in your tokens and the encryption key above"
    printf '  5. Run: cd %q && source .venv/bin/activate && python bot.py\n' "$TARGET_DIR"
else
    echo " Dependencies updated."
fi
echo
printf 'Run tests with: cd %q && .venv/bin/python -m pytest tests/ -v\n' "$TARGET_DIR"
