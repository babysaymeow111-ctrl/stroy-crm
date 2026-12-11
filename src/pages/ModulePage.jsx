import { Link, useParams } from 'react-router-dom';
import { modules } from '../modules.js';

export default function ModulePage() {
  const { moduleId } = useParams();
  const mod = modules.find((m) => m.id === moduleId);

  if (!mod) {
    return (
      <div className="page">
        <h1>Модуль не найден</h1>
        <p>
          Модуля <code>{moduleId}</code> нет в реестре.{' '}
          <Link to="/">На главную</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="module-header">
        <span className="module-icon">{mod.icon}</span>
        <div>
          <h1>{mod.title}</h1>
          <p className="subtitle">{mod.description}</p>
        </div>
      </div>
      <div className="placeholder">
        <p>Модуль «{mod.title}» находится в разработке.</p>
        <p>Скоро здесь появятся функции отдела.</p>
      </div>
    </div>
  );
}