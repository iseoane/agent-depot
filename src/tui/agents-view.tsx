import { Text } from "./safe-text.js";

import type { SourceOperations } from "../sources.js";
import type { TuiEnvironment } from "./environment.js";

export function AgentsView(props: {
  readonly operations: SourceOperations;
  readonly environment?: TuiEnvironment | undefined;
  readonly onCapturingChange?: (value: boolean) => void;
}) {
  void props;
  return <Text>Agents</Text>;
}
