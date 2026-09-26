$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$logDir = Join-Path $repoRoot "logs"
$logFile = Join-Path $logDir "cosmicbot-monitor.log"
$restartDelaySeconds = 5
$maxRestartsBeforeExit = 10
$loopCount = 0

function Write-BotLog {
    param([string]$Message)

    $timestamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$timestamp] $Message"

    New-Item -Path $logDir -ItemType Directory -Force | Out-Null
    Add-Content -Path $logFile -Value $line
    Write-Host $line
}

Write-BotLog "CosmicBot monitor started. Watching: $repoRoot"

while ($true) {
    try {
        $loopCount++
        Write-BotLog "Starting bot process (attempt $loopCount)..."

        $botProcess = Start-Process -FilePath "node" -ArgumentList "index.js" -WorkingDirectory $repoRoot -PassThru -NoNewWindow
        $botProcess.WaitForExit()

        $exitCode = $botProcess.ExitCode
        Write-BotLog "Bot exited with code $exitCode."

        if ($loopCount -ge $maxRestartsBeforeExit) {
            Write-BotLog "Restart limit reached ($maxRestartsBeforeExit). Stopping monitor."
            exit 0
        }

        Write-BotLog "Restarting in $restartDelaySeconds seconds..."
        Start-Sleep -Seconds $restartDelaySeconds
    }
    catch {
        Write-BotLog "Bot monitor error: $($_.Exception.Message)"
        Write-BotLog "Restarting monitor in $restartDelaySeconds seconds..."
        Start-Sleep -Seconds $restartDelaySeconds
    }
}
