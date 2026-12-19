#!/bin/sh
# Opens a staged project with the GameMaker IDE's own ProjectTool and saves a copy.
# Usage: validate-project.sh <ProjectTool> <project.yyp> <saved-copy.yyp>
set -e
script=$(mktemp)
printf 'PROJECT OPEN SOURCE=%s\nPROJECT SAVE DESTINATION=%s\n' "$2" "$3" > "$script"
"$1" SCRIPT PATH="$script"
rm -f "$script"
