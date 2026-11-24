param(
  [Parameter(Mandatory=$true)][string]$Prompt,
  [string]$Model = "gemini-4-neon-medium"
)
# Gemini'ye tek seferlik, dosya yazmayan (plan modu) soru sorar.
& "$env:LOCALAPPDATA\agy\bin\agy.exe" -p $Prompt --model $Model --mode plan --print-timeout 10m
