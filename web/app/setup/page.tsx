import { notFound } from "next/navigation";
import { setupAction } from "@/app/actions";
import { AccountFields } from "@/components/account";
import { Form } from "@/components/client";
import { Phone } from "@/components/ui";
import { q } from "@/lib/db";

export default async function Setup() {
  if ((await q("select 1 from users where is_admin")).length) notFound();
  return <Phone><h1>Create the first admin</h1>
    <Form action={setupAction}><label>Setup token<input name="token" type="password" autoComplete="off" required /></label><AccountFields /><button className="main">Create admin</button></Form></Phone>;
}
