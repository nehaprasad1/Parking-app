import { demoLogin, loginAction } from "@/app/actions";
import { Form } from "@/components/client";
import { Phone } from "@/components/ui";
import { demoMode } from "@/lib/db";

export default function Login() {
  return (
    <Phone>
      <h1>Park by number plate</h1>
      <p className="muted">Find the nearest lot with space, hold a spot and pay from your phone.</p>
      {demoMode() && <form action={demoLogin} className="due stack">
        <h2>Try the demo</h2>
        <button className="main" name="who" value="driver">Open as a driver</button>
        <button name="who" value="admin">Open as the admin</button>
        <p className="muted">Sample data only. Please do not enter real plates.</p>
      </form>}
      <Form action={loginAction}>
        <label>Username<input name="username" autoComplete="username" autoCapitalize="none" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="main">Log in</button>
      </Form>
      <p>New here? <a href="/register">Create an account</a></p>
      <p>Parked without an account? <a href="/pay">Pay by number plate</a></p>
    </Phone>
  );
}
