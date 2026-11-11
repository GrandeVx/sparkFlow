import { Route, Switch } from 'wouter';
import { CanvasPage } from './canvas/CanvasPage';
import { LeftSaves } from './flow/LeftSaves';
import { FlowsPage } from './flows/FlowsPage';
import { HomePage } from './home/HomePage';
import { ModelsPage } from './models/ModelsPage';
import { NotFound } from './shell/NotFound';
import { Shell } from './shell/Shell';
import { useStudioEvents } from './status/live';
import { StatusPage } from './status/StatusPage';

// Routes are real URLs (wouter: the history API, back and forward, deep links, in about 2 KB). The canvas is
// full-bleed; every other page sits beside the sidebar.
export function App() {
  useStudioEvents();
  return (
    <>
      <Switches />
      <LeftSaves />
    </>
  );
}

function Switches() {
  return (
    <Switch>
      <Route path="/flows/:id">{({ id }) => <CanvasPage key={id} id={id} />}</Route>
      <Route>
        <Shell>
          <Switch>
            <Route path="/" component={HomePage} />
            <Route path="/flows" component={FlowsPage} />
            <Route path="/models" component={ModelsPage} />
            <Route path="/status" component={StatusPage} />
            <Route component={NotFound} />
          </Switch>
        </Shell>
      </Route>
    </Switch>
  );
}
