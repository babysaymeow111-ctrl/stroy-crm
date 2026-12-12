// Реестр модулей CRM. Каждый отдел — отдельный модуль.
// Новые отделы добавляются одной записью сюда.
// icon — ключ из src/components/Icon.jsx (SVG-иконки).
export const modules = [
  {
    id: 'dashboard',
    title: 'Главная',
    icon: 'dashboard',
    description: 'Обзор по всем отделам.',
  },
  {
    id: 'accounting',
    title: 'Бухгалтерия',
    icon: 'accounting',
    price: 300,
    description: 'Счета, платежи, бюджеты проектов, первичная документация.',
  },
  {
    id: 'sales',
    title: 'Продажи',
    icon: 'sales',
    price: 500,
    description: 'Лиды, сделки, воронка продаж, коммерческие предложения.',
  },
  {
    id: 'legal',
    title: 'Юристы',
    icon: 'legal',
    price: 300,
    description: 'Договоры, претензии, разрешения на строительство, споры.',
  },
  {
    id: 'construction',
    title: 'Строители',
    icon: 'construction',
    price: 500,
    description: 'Объекты, графики работ, задачи и наряды-допуски.',
  },
  {
    id: 'estimates',
    title: 'Сметы и калькуляции',
    icon: 'estimates',
    price: 300,
    description: 'Сметы по позициям, расчёт стоимости, согласование.',
  },
  {
    id: 'purchases',
    title: 'Закупки и поставки',
    icon: 'purchases',
    price: 300,
    description: 'Заявки на материалы, заказы поставщикам, сроки поставки.',
  },
  {
    id: 'objects',
    title: 'Объекты и календарь',
    icon: 'objects',
    price: 300,
    description: 'Реестр объектов, сроки начала и окончания, график работ.',
  },
  {
    id: 'quality',
    title: 'Отдел качества',
    icon: 'quality',
    price: 200,
    description: 'Проверки, дефектные ведомости, предписания и устранение.',
  },
];