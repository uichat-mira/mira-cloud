// Session storage has no transaction primitive. Keep paired updates synchronous
// and restore the exact original bytes if the second write fails.
type Entry = readonly [key: string, value: string | null];

function write([key, value]: Entry) {
  if (value === null) sessionStorage.removeItem(key);
  else sessionStorage.setItem(key, value);
}

export function writeSessionPair(first: Entry, second: Entry) {
  const previous = sessionStorage.getItem(first[0]);
  write(first);
  try {
    write(second);
  } catch (error) {
    write([first[0], previous]);
    throw error;
  }
}
