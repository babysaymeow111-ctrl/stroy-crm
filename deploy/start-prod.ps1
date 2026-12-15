# Продакшн-запуск СтройCRM. Используется автозагрузкой Windows (папка Startup)
# и вручную. Сервер сам поднимает все порты: 3001 (API), 80 (HTTP), 443 (HTTPS),
# 25 (SMTP-приём писем). PORT выставляем только если нужен нестандартный API-порт.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# если сервер уже работает — не запускаем второй экземпляр
$existing = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
if ($existing) { exit 0 }

Start-Process -WindowStyle Hidden -WorkingDirectory $repo -FilePath 'node' -ArgumentList 'server/index.js'