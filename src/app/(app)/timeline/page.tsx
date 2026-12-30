import { redirect } from "next/navigation"

/** The Timeline became Milestones (TML-01); old links keep working. */
export default function Timeline() {
  redirect("/milestones")
}
