import { registerAction } from "@/app/actions";
import { AccountFields } from "@/components/account";
import { Form } from "@/components/client";
import { Phone } from "@/components/ui";

export default function Register() {
  return <Phone><h1>Create an account</h1>
    <Form action={registerAction}><AccountFields /><button className="main">Create account</button></Form>
    <p>Already have one? <a href="/login">Log in</a></p></Phone>;
}
