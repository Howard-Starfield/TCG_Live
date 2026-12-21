import { useSession } from '../data';
import { LoginScreen } from '../features/shell/LoginScreen';
import { UpdateNotice } from '../features/shell/UpdateNotice';
import { Shell } from '../features/shell/Shell';
import { SetupWizard } from '../features/setup/SetupWizard';

/** Signed in: the console. Anything else: the login screen (which also covers signing-in and errors). */
export function SessionGate() {
  const session = useSession();
  if (session.status === 'signed-in' && session.session)
    return <>{session.session.setup ? <SetupWizard /> : <Shell session={session.session} />}
      {session.session.portable && <UpdateNotice />}</>;
  return <LoginScreen />;
}
