import { JSON } from "../../../json-as/assembly/index";

export function validate(text: string): bool {
  return JSON.validate(text);
}

export function quote(text: string): string {
  return JSON.stringify<string>(text);
}
