import { Check, Monitor, Moon, Sun } from "lucide-react";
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
const accentKey = "eventarc.accent";
const accents = [
  { name: "Blue", light: "#193e73", dark: "#90caff" },
  { name: "Violet", light: "#5145cf", dark: "#b5a8ff" },
  { name: "Rose", light: "#af315f", dark: "#ff99bb" },
  { name: "Amber", light: "#984b05", dark: "#ffbf70" },
  { name: "Green", light: "#247047", dark: "#84dba5" },
  { name: "Teal", light: "#056d75", dark: "#6edbdc" },
];
type Accent = (typeof accents)[number];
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
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function readPreference(): Preference {
  const saved = read(key);
  if (saved === "light" || saved === "dark") return saved;

  return "automatic";
}
const Appearance = createContext<{
  mode: "light" | "dark";
  accent: Accent;
  setAccent: (value: Accent) => void;
  preference: Preference;
  choose: (value: Preference) => void;
} | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [preference, choose] = useState(readPreference);
  const [accent, setAccent] = useState(() => {
    const saved = read(accentKey);
    return accents.find((a) => a.name === saved) ?? accents[0];
  });
  const dark = useSyncExternalStore(subscribe, () => system.matches);
  const mode = preference === "automatic" ? (dark ? "dark" : "light") : preference;
  useLayoutEffect(() => {
    document.documentElement.style.colorScheme = mode;
    document.documentElement.style.setProperty("--brand", accent[mode]);
  }, [mode, accent]);
  useLayoutEffect(() => {
    try {
      localStorage.setItem(key, preference);
      localStorage.setItem(accentKey, accent.name);
    } catch {
      // Keep the selection for this session.
    }
  }, [preference, accent]);
  return (
    <Appearance.Provider value={{ mode, preference, choose, accent, setAccent }}>
      {children}
    </Appearance.Provider>
  );
}

export function useAppearance() {
  const value = useContext(Appearance);
  if (!value) throw Error("Missing appearance provider");
  return value;
}

export function Settings() {
  const { preference, choose, mode, accent, setAccent } = useAppearance();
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
        <h3 id="accent-title">Accent</h3>
        <div className="swatches" role="radiogroup" aria-labelledby="accent-title">
          {accents.map((option) => (
            <label key={option.name}>
              <input
                type="radio"
                name="accent"
                value={option.name}
                checked={accent === option}
                onChange={() => setAccent(option)}
              />
              <span style={{ backgroundColor: option[mode] }}>
                {accent === option && <Check aria-hidden="true" />}
              </span>
              {option.name}
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
