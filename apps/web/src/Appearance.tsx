import { Monitor, Moon, Sun } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import "./appearance.css";

const key = "eventarc.appearance";
const options = [
  ["light", "Light", Sun],
  ["dark", "Dark", Moon],
  ["automatic", "Automatic", Monitor],
] as const;
type Preference = (typeof options)[number][0];
const system = window.matchMedia("(prefers-color-scheme: dark)");
function subscribe(update: () => void) {
  system.addEventListener("change", update);
  return () => system.removeEventListener("change", update);
}
function readPreference(): Preference {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage can be disabled in private browsing.
  }
  return "automatic";
}
const Appearance = createContext<{
  mode: "light" | "dark";
  preference: Preference;
  choose: (value: Preference) => void;
} | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [preference, choose] = useState(readPreference);
  const dark = useSyncExternalStore(subscribe, () => system.matches);
  const mode = preference === "automatic" ? (dark ? "dark" : "light") : preference;
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = mode;
  }, [mode]);
  useLayoutEffect(() => {
    try {
      localStorage.setItem(key, preference);
    } catch {
      // Keep the selection for this session.
    }
  }, [preference]);
  return <Appearance.Provider value={{ mode, preference, choose }}>{children}</Appearance.Provider>;
}

export function useAppearance() {
  const value = useContext(Appearance);
  if (!value) throw Error("Missing appearance provider");
  return value;
}

export function Settings() {
  const { preference, choose } = useAppearance();
  return (
    <section>
      <h1>Settings</h1>
      <div className="appearance">
        <h2 id="appearance-title">Appearance</h2>
        <p>Automatic follows your device’s light or dark mode.</p>
        <div role="radiogroup" aria-labelledby="appearance-title">
          {options.map(([value, label, Icon]) => (
            <label key={value}>
              <input
                type="radio"
                name="appearance"
                value={value}
                checked={preference === value}
                onChange={() => choose(value)}
              />
              <Icon aria-hidden="true" />
              {label}
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
