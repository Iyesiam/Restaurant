import { redirect } from "next/navigation";

// The landing page comes in its own step; until then the front door is the branches.
export default function Home() {
  redirect("/order");
}
