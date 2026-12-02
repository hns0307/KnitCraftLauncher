import { useState } from 'react';

interface Snapshot<T> { revision: number; value: T }

/** A revision may advance under another form while the edited fields still match their baseline. */
export function useSettingsDraft<T>(saved: Snapshot<T> | undefined, fallback: T, equal: (a: T, b: T) => boolean) {
  const [edit, setEdit] = useState<{ base: T; value: T }>();
  const value = edit?.value ?? saved?.value ?? fallback;
  const conflict = !!edit && !!saved && !equal(saved.value, edit.base) && !equal(saved.value, edit.value);
  return {
    value, conflict, revision: saved?.revision,
    change(next: T) {
      setEdit(current => saved && equal(next, saved.value) ? undefined : { base: current?.base ?? saved?.value ?? fallback, value: next });
    },
    reset() { setEdit(undefined); },
    keep() { if (saved && edit) setEdit({ base: saved.value, value: edit.value }); },
  };
}
