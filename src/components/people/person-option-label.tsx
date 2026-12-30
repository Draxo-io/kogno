import { personHint } from "@/lib/person-hint"

type Props = {
  person: Parameters<typeof personHint>[0]
}

// Name on top, the distinguishing details underneath, and a warning when the
// contact looks like a duplicate of another one.
export function PersonOptionLabel({ person }: Props) {
  const hint = personHint(person)
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5 truncate">
        <span className="truncate">{person.name}</span>
        {person.possibleDuplicate && (
          <span className="shrink-0 rounded bg-amber-100 px-1 py-px text-[10px] font-medium text-amber-800">possible duplicate</span>
        )}
      </span>
      {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
    </span>
  )
}
