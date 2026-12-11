// Шаблоны документов с автоподстановкой данных заявки (этап 2 роадмапа).
// Генерируются как HTML-файлы .doc — открываются в Word.

const fmt = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString('ru-RU')
    : '«___» __________ 20__ г.';

const TEMPLATES = [
  {
    id: 'contract',
    label: 'Договор',
    build: (l) => `
      <h2>Договор подряда № ${Date.now() % 100000}</h2>
      <p>г. ________________&nbsp;&nbsp;&nbsp;&nbsp;${fmt(l.createdAt)}</p>
      <p>Исполнитель, именуемый в далее «Исполнитель», с одной стороны, и
      Заказчик <b>${l.client || '________________'}</b>, именуемый в далее «Заказчик»,
      с другой стороны, заключили настоящий договор о нижеследующем:</p>
      <p><b>1. Предмет договора.</b> Исполнитель принимает на себя обязательство
      выполнить по заданию Заказчика работы по объекту: <b>${l.object || '________________'}</b>
      («${l.title}»), а Заказчик принять и оплатить результат работ.</p>
      <p><b>2. Срок выполнения работ:</b> до ${l.deadline ? l.deadline.split('-').reverse().join('.') : '________________'}.</p>
      <p><b>3. Стоимость и порядок расчётов</b> определяются приложением-сметой,
      подписываемой сторонами.</p>
      <p><b>4. Контакты Заказчика:</b> ${l.phone || '________________'}.</p>
      <br/>
      <p>Исполнитель: ________________&nbsp;&nbsp;&nbsp;&nbsp;Заказчик: ________________</p>
    `,
  },
  {
    id: 'act',
    label: 'Акт',
    build: (l) => `
      <h2>Акт выполненных работ</h2>
      <p>г. ________________&nbsp;&nbsp;&nbsp;&nbsp;${fmt(l.updatedAt)}</p>
      <p>Настоящий акт составлен о том, что Исполнителем выполнены, а Заказчиком
      приняты следующие работы по объекту: <b>${l.object || '________________'}</b>
      («${l.title}»).</p>
      <p>Заказчик: <b>${l.client || '________________'}</b>${l.phone ? `, тел. ${l.phone}` : ''}.</p>
      <p>Претензий по объёму, качеству и срокам выполнения работ Заказчик не имеет.</p>
      <br/>
      <p>Исполнитель: ________________&nbsp;&nbsp;&nbsp;&nbsp;Заказчик: ________________</p>
    `,
  },
  {
    id: 'kp',
    label: 'КП',
    build: (l) => `
      <h2>Коммерческое предложение</h2>
      <p>Уважаемый(-ая), <b>${l.client || 'коллеги'}</b>!</p>
      <p>Предлагаем выполнить работы по вашему объекту:
      <b>${l.object || '________________'}</b> — «${l.title}».</p>
      <p>${l.comment || 'Все детали и расчёт стоимости готовы обсудить по телефону.'}</p>
      <p><b>Ориентировочный срок готовности:</b>
      ${l.deadline ? l.deadline.split('-').reverse().join('.') : 'по согласованию'}.</p>
      <p>Свяжитесь с нами: ${l.phone || '________________'}.</p>
      <p>С уважением, ваш менеджер.</p>
    `,
  },
];

// скачать документ как .doc с подставленными данными заявки
export function downloadTemplate(tpl, lead) {
  const html = `<!doctype html><html><head><meta charset="utf-8">
    <style>body{font-family:Calibri,Arial,sans-serif;font-size:12pt;line-height:1.5}
    h2{text-align:center}</style></head>
    <body>${tpl.build(lead)}</body></html>`;
  const blob = new Blob(['\uFEFF' + html], { type: 'application/msword' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${tpl.label}-${(lead.client || lead.title || 'заявка').replace(/[^\wа-яА-ЯёЁ -]/g, '').trim()}.doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export { TEMPLATES };