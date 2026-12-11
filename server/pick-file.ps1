# Окно выбора файла для СтройCRM.
# Показывает диалог OpenFileDialog поверх всех окон и печатает выбранный путь (UTF-8).
# Если выбор отменён — не печатает ничего.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms

# Тестовый режим: если задан STROYCRM_PICK_TEST_PATH — вернуть этот путь без диалога.
if ($env:STROYCRM_PICK_TEST_PATH) {
  if (Test-Path -LiteralPath $env:STROYCRM_PICK_TEST_PATH -PathType Leaf) {
    [Console]::Out.WriteLine($env:STROYCRM_PICK_TEST_PATH)
  }
  exit 0
}

$form = New-Object System.Windows.Forms.Form
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(1, 1)
$form.Opacity = 0

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'СтройCRM — выберите файл документа'
$dlg.Filter = 'Документы (*.pdf;*.xls;*.xlsx;*.doc;*.docx)|*.pdf;*.xls;*.xlsx;*.doc;*.docx|Все файлы (*.*)|*.*'
$dlg.Multiselect = $false
$dlg.ShowReadOnly = $false

$null = $dlg.ShowDialog($form)
if ($dlg.FileName -and (Test-Path -LiteralPath $dlg.FileName -PathType Leaf)) {
  [Console]::Out.WriteLine($dlg.FileName)
}
$form.Dispose()
$dlg.Dispose()