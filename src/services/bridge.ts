import { collieApi, isTauriRuntime } from "./collieApi";
import { mockBridge } from "./mockBridge";

export const api: typeof collieApi = isTauriRuntime() ? collieApi : mockBridge;
