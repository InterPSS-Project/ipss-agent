#!/usr/bin/env sh
# Sync the canonical DSH skills and the Codex plugin skills to their installs.
#
#   .agents/skills/<name>/SKILL.md      DSH canonical. DSH discovers it as /<name> in this repo.
#   <DSH_HOME>/skills/<name>/SKILL.md   user-level DSH root (rank 400), so /<name> appears in the
#                                       composer's "/" menu in EVERY DSH session, whatever the
#                                       workspace -- SYNC_DSH_SKILLS=1
#   plugins/ipss-agent/skills/          Codex canonical. These are the Codex-specific skills bundled
#                                       in the InterPSS Desktop plugin, including support files.
#   ~/.agents/skills/<name>/            User-level Codex skills copied from the plugin tree --
#                                       SYNC_CODEX_SKILLS=1
#   <CODEX_HOME>/prompts/<name>.md      Legacy Codex custom prompts generated from the plugin
#                                       skills -- SYNC_CODEX_PROMPTS=1
#
# Usage: SYNC_DSH_SKILLS=1 scripts/sync_ipss_skills.sh
#        SYNC_CODEX_SKILLS=1 scripts/sync_ipss_skills.sh
#        SYNC_CODEX_PROMPTS=1 scripts/sync_ipss_skills.sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
DSH_SRC="$ROOT/.agents/skills"
CODEX_SRC="$ROOT/plugins/ipss-agent/skills"
CODEX_SKILLS="${CODEX_SKILLS_HOME:-$HOME/.agents/skills}"

if [ "${SYNC_DSH_SKILLS:-0}" != "1" ] &&
   [ "${SYNC_CODEX_SKILLS:-0}" != "1" ] &&
   [ "${SYNC_CODEX_PROMPTS:-0}" != "1" ] &&
   [ "${SYNC_CODEX:-0}" != "1" ]; then
  echo "nothing to do: select at least one sync target" >&2
  echo "  SYNC_DSH_SKILLS=1     install every skill under ${DSH_HOME:-$HOME/.dsh}/skills" >&2
  echo "  SYNC_CODEX_SKILLS=1   install plugin skills under $CODEX_SKILLS" >&2
  echo "  SYNC_CODEX_PROMPTS=1  update legacy prompts under ${CODEX_HOME:-$HOME/.codex}/prompts" >&2
  echo "  SYNC_CODEX=1          backward-compatible alias for SYNC_CODEX_SKILLS=1" >&2
  exit 2
fi

if [ "${SYNC_DSH_SKILLS:-0}" = "1" ] && [ ! -d "$DSH_SRC" ]; then
  echo "error: canonical DSH skills not found: $DSH_SRC" >&2
  exit 1
fi

if { [ "${SYNC_CODEX_SKILLS:-0}" = "1" ] ||
     [ "${SYNC_CODEX_PROMPTS:-0}" = "1" ] ||
     [ "${SYNC_CODEX:-0}" = "1" ]; } && [ ! -d "$CODEX_SRC" ]; then
  echo "error: Codex plugin skills not found: $CODEX_SRC" >&2
  exit 1
fi

# body only: drop the leading YAML frontmatter block (a prompt file's frontmatter is read as its
# own metadata, not as skill metadata)
body() {
  awk 'n < 2 && /^---[[:space:]]*$/ { n++; next } n >= 2 { print }' "$1"
}

# one-line description for a prompt file: metadata.short-description, else the first sentence
# of the skill description, else the folder name
describe() {
  desc="$(sed -n 's/^[[:space:]]*short-description:[[:space:]]*//p' "$1" | head -1)"
  if [ -z "$desc" ]; then
    desc="$(sed -n 's/^description:[[:space:]]*//p' "$1" | head -1 | sed 's/\. Use when.*$//; s/\.$//')"
  fi
  [ -n "$desc" ] || desc="$2"
  printf '%s' "$desc" | tr -d '"'
}

# ---- Legacy Codex custom prompts -------------------------------------------
# Prompt files are retained for older workflows that still invoke $<name> through
# CODEX_HOME/prompts. Their source is the Codex plugin skill, never the DSH tree.
if [ "${SYNC_CODEX_PROMPTS:-0}" = "1" ]; then
  prompts="${CODEX_HOME:-$HOME/.codex}/prompts"
  mkdir -p "$prompts"
  for dir in "$CODEX_SRC"/*/; do
    name="$(basename "$dir")"
    skill="$dir/SKILL.md"
    [ -f "$skill" ] || continue

    dest="$prompts/$name.md"

    {
      printf -- '---\ndescription: %s\n---\n' "$(describe "$skill" "$name")"
      printf '<!-- Generated from plugins/ipss-agent/skills/%s/SKILL.md (Codex plugin skill).\n' "$name"
      printf '     Regenerate with: SYNC_CODEX_PROMPTS=1 scripts/sync_ipss_skills.sh\n'
      printf '     Prefer the installed Codex skill when both a skill and this legacy prompt exist. -->\n\n'
      body "$skill"
      printf '\n---\n\n**This invocation:** $ARGUMENTS\n'
    } > "$dest"

    if [ -s "$dest" ]; then
      echo "prompt  -> $dest"
    else
      echo "error: could not write $dest (outside the write sandbox?)" >&2
    fi
  done
fi

# ---- DSH user-level skills --------------------------------------------------
# DSH scans <projectRoot>/.agents/skills for sessions opened in this repo, and the user root
# <DSH_HOME>/skills (default ~/.dsh/skills) for every session. Copying each skill bundle there
# makes /<name> available from the composer's "/" menu everywhere, not just inside this repo.
if [ "${SYNC_DSH_SKILLS:-0}" = "1" ]; then
  dsh_skills="${DSH_HOME:-$HOME/.dsh}/skills"
  mkdir -p "$dsh_skills"
  for dir in "$DSH_SRC"/*/; do
    name="$(basename "$dir")"
    skill="$dir/SKILL.md"
    [ -f "$skill" ] || continue

    dest="$dsh_skills/$name/SKILL.md"
    mkdir -p "$(dirname "$dest")"
    cp "$skill" "$dest"

    if [ -s "$dest" ]; then
      echo "dsh     -> $dest"
    else
      echo "error: could not write $dest (outside the write sandbox?)" >&2
    fi
  done
fi

# ---- Codex user-level skills ------------------------------------------------
# Codex discovers personal skills under ~/.agents/skills. Copy each complete
# plugin skill bundle so SKILL.md can reference its bundled scripts/references.
# SYNC_CODEX=1 is retained as the old flag name and maps to the same target.
if [ "${SYNC_CODEX_SKILLS:-0}" = "1" ] || [ "${SYNC_CODEX:-0}" = "1" ]; then
  mkdir -p "$CODEX_SKILLS"
  for dir in "$CODEX_SRC"/*/; do
    name="$(basename "$dir")"
    skill="$dir/SKILL.md"
    [ -f "$skill" ] || continue

    dest="$CODEX_SKILLS/$name"
    mkdir -p "$dest"
    cp -R "$dir"/. "$dest"/
    echo "codex   -> $dest"

    # Older setups kept only ipss-sim under CODEX_HOME/skills. If that legacy
    # copy exists, keep it aligned with the plugin version instead of leaving
    # an older skill with the same $name visible.
    legacy="${CODEX_HOME:-$HOME/.codex}/skills/$name/SKILL.md"
    if [ -f "$legacy" ]; then
      cp "$skill" "$legacy"
      echo "codex   -> $legacy (legacy skill copy updated)"
    fi
  done
fi
