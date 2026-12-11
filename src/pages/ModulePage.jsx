import { Link, useParams } from 'react-router-dom';
import { modules } from '../modules.js';

export default function ModulePage() {
  const { moduleId } = useParams();
  const mod = modules.find((m) => m.id === moduleId);

  if (!mod) {
    return (
      <div className="placeholder">
        <p>
          Модуля <code>{moduleId}</code> нет в реестре.{' '}
          <Link to="/">На главную</Link>
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{mod.title}</h1>
          <p className="subtitle">{mod.description}</p>
        </div>
      </div>

      <div className="placeholder">
        <p>Модуль «{mod.title}» находится в разработке.</p>
        <p>Скоро здесь появятся функции отдела.</p>
      </div>
    </>
  );
}