import { useEffect, useState } from 'react';
import 'bootstrap-icons/font/bootstrap-icons.css';
import '@xyflow/react/dist/style.css';
import '../theme/tokens.css';
import '../theme/base.css';
import '../theme/views.css';
import '../layout/responsive.css';
import '../workflow/canvas.css';
import '../primitives/markdown-text.css';
import '../primitives/code.css';
import './projects.css';
import './studio.css';
import '../library/library.css';
import ProjectShell from './ProjectShell';
import Welcome from './Welcome';
import { parseHash, projectHash, type ProjectRoute } from './logic';

export function ProjectApp() {
  const [route, setRoute] = useState<ProjectRoute>(() => parseHash(location.hash));
  useEffect(() => {
    const sync = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  function navigate(hash: string) {
    if (location.hash.slice(1) === hash) {
      setRoute(parseHash('#' + hash));
      return;
    }
    location.hash = hash;
  }

  function welcome() {
    if (location.hash) history.pushState(null, '', location.pathname + location.search);
    setRoute({ screen: 'welcome' });
  }

  if (route.screen === 'project')
    return (
      <ProjectShell
        key={route.projectId}
        projectId={route.projectId}
        workflowId={route.workflowId}
        view={route.view}
        runId={route.runId}
        onNavigate={navigate}
        onWelcome={welcome}
      />
    );
  return <Welcome onEnter={(projectId, workflowId) => navigate(projectHash(projectId, workflowId))} />;
}

export default ProjectApp;
