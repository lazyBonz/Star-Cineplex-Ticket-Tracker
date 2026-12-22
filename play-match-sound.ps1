param(
    [Parameter(Mandatory = $true)]
    [string]$Path
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Path)) {
    Write-Error "Match sound file not found: $Path"
    exit 1
}

Add-Type -AssemblyName PresentationCore

$player = New-Object System.Windows.Media.MediaPlayer
$player.Volume = 1.0
$player.Open([System.Uri]::new($Path))
$player.Play()

$durationDeadline = (Get-Date).AddSeconds(10)
while (-not $player.NaturalDuration.HasTimeSpan -and (Get-Date) -lt $durationDeadline) {
    Start-Sleep -Milliseconds 100
}

if ($player.NaturalDuration.HasTimeSpan) {
    $playSeconds = [Math]::Ceiling($player.NaturalDuration.TimeSpan.TotalSeconds) + 1
} else {
    $playSeconds = 60
}

Start-Sleep -Seconds $playSeconds
$player.Stop()
$player.Close()
