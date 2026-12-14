# Продакшн-запуск СтройCRM на порту 80 (http://stroycrm-pro.ru)
# Используется автозагрузкой Windows (папка Startup) и вручную.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# если сервер уже работает — не запускаем второй экземпляр
$existing = Get-NetTCPConnection -State Listen -LocalPort 80 -ErrorAction SilentlyContinue
if ($existing) { exit 0 }

$env:PORT = '80'
Start-Process -WindowStyle Hidden -WorkingDirectory $repo -FilePath 'node' -ArgumentList 'server/index.js'