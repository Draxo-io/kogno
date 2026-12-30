import { RoutineDetail } from "@/components/routines/routine-detail"

export default async function RoutineDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <RoutineDetail routineId={id} />
}
