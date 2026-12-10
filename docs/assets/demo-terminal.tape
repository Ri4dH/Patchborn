# Regenerate docs/assets/demo-terminal.gif (https://github.com/charmbracelet/vhs):
#   docker compose up -d --wait    # the demo must be running (no incidents yet for the dashboard GIF)
#   vhs docs/assets/demo-terminal.tape     # run from the repository root
Output docs/assets/demo-terminal.gif

Set Shell "bash"
Set FontSize 14
Set Width 800
Set Height 540
Set Padding 18
Set Theme "Dracula"
Set TypingSpeed 45ms
Set Framerate 20
Set PlaybackSpeed 1.0

Hide
Type "export PS1='$ ' FORCE_COLOR=1 DEMO_PAUSE_MS=900" Enter
Type "clear" Enter
Show

Sleep 500ms
Type "pnpm -s demo:attack"
Sleep 400ms
Enter
Sleep 9s
