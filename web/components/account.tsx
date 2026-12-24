export const AccountFields = () => <>
  <label>Name<input name="name" autoComplete="name" required /></label>
  <label>Username<input name="username" autoComplete="username" autoCapitalize="none" required /></label>
  <label>Email<input name="email" type="email" autoComplete="email" required /></label>
  <label>Password, 8 characters or more<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
</>;
