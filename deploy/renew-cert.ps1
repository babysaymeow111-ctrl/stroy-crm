# Автопродление сертификата Let's Encrypt (win-acme) + перевод в PEM + перезапуск сервера.
# Запускается планировщиком Windows (schtasks) или вручную.
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$wacs = Join-Path (Split-Path -Parent $repo) 'tools\win-acme\wacs.exe'
$certs = Join-Path (Split-Path -Parent $repo) 'tools\certs'
$ossl = 'C:\Program Files\Git\usr\bin\openssl.exe'

# 1. продление через win-acme (если до истечения меньше 30 дней — решает сам).
#    Дополнительно выпускаем сертификат способом HTTP-01 (issue-cert-http.mjs)
#    сразу на все три имени: stroycrm-pro.ru, www и admin. В хранилище win-acme
#    имени admin нет, поэтому его PEM-файлы важнее — они копируются в шаг 3.
& $wacs --renew --baseuri 'https://acme-v02.api.letsencrypt.org/directory' --accepttos | Out-Null
node (Join-Path $PSScriptRoot 'issue-cert-http.mjs') | Out-Null

# 2. win-acme пишет PFX со старым шифром (RC2), который Node не читает —
#    переэкспортируем в современный PFX и достаём PEM
$pfx = Join-Path $certs 'stroycrm-pro.ru.pfx'
$flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable -bor
         [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet -bor
         [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::MachineKeySet
$cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($pfx, '', $flags)
$bytes = $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, 'stroycrm')
$tmp = Join-Path $certs 'stroycrm-pro.ru-reexport.pfx'
[System.IO.File]::WriteAllBytes($tmp, $bytes)

$key = Join-Path $certs 'stroycrm-pro.ru.key'
$crt = Join-Path $certs 'stroycrm-pro.ru.crt'
& $ossl pkcs12 -in $tmp -nocerts -nodes -out $key -passin pass:stroycrm 2>$null | Out-Null
& $ossl pkcs12 -in $tmp -clcerts -nokeys -out $crt -passin pass:stroycrm 2>$null | Out-Null
Remove-Item $tmp -ErrorAction SilentlyContinue

# 3. полная цепочка: если issue-cert-http.mjs успешно выпустил сертификат на все
#    имена (deploy\certs\fullchain.pem — уже полная цепочка), берём его;
#    иначе старая схема из PFX win-acme
$full = Join-Path $certs 'stroycrm-pro.ru-fullchain.crt'
$httpFull = Join-Path $PSScriptRoot 'certs\fullchain.pem'
$httpKey = Join-Path $PSScriptRoot 'certs\privkey.pem'
if (Test-Path $httpFull) {
  Copy-Item $httpFull $full -Force
  if (Test-Path $httpKey) { Copy-Item $httpKey $key -Force }
} else {
  Get-Content $crt, (Join-Path $certs 'int-yr2.pem'), (Join-Path $certs 'root-yr.pem'), (Join-Path $certs 'isrgrootx1.pem') |
    Set-Content $full
}

# 4. перезапуск сервера, чтобы он подхватил новый сертификат
Get-Process node -ErrorAction SilentlyContinue |
  Where-Object { (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine -like '*server/index.js*' } |
  Stop-Process -Force
Start-Sleep 1
& (Join-Path $repo 'deploy\start-prod.ps1')