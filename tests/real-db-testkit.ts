import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

export interface DockerTestContainer {
  id: string;
  name: string;
  host: string;
  ports: Record<string, number>;
  stop(): void;
  logs(): string;
}

interface StartDockerContainerOptions {
  namePrefix: string;
  image: string;
  ports: string[];
  env?: Record<string, string> | undefined;
  command?: string[] | undefined;
}

interface WaitForConditionOptions {
  timeoutMs?: number | undefined;
  intervalMs?: number | undefined;
  onTimeout?: (() => string | undefined) | undefined;
}

export function isDockerAvailable(): boolean {
  const result = spawnSync("docker", ["info", "--format", "{{json .ServerVersion}}"], {
    stdio: "ignore",
  });

  return result.status === 0;
}

export function startDockerContainer(
  options: StartDockerContainerOptions,
): DockerTestContainer {
  const name = `${options.namePrefix}-${process.pid}-${randomUUID().slice(0, 8)}`;
  const args = ["run", "-d", "--rm", "--name", name];

  for (const [key, value] of Object.entries(options.env ?? {})) {
    args.push("-e", `${key}=${value}`);
  }

  for (const port of options.ports) {
    args.push("-p", `127.0.0.1::${port}`);
  }

  args.push(options.image, ...(options.command ?? []));
  const id = runDockerCommand(args).trim();
  const ports = Object.fromEntries(
    options.ports.map((port) => [port, resolveDockerPort(name, port)]),
  );

  return {
    id,
    name,
    host: "127.0.0.1",
    ports,
    stop() {
      runDockerCommand(["rm", "-f", name], { allowFailure: true });
    },
    logs() {
      return runDockerCommand(["logs", name], { allowFailure: true }).trim();
    },
  };
}

export async function waitForCondition(
  label: string,
  action: () => Promise<void>,
  options: WaitForConditionOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 90_000;
  const intervalMs = options.intervalMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      await action();
      return;
    } catch (error) {
      lastError = error;
      await sleep(intervalMs);
    }
  }

  const extra = options.onTimeout?.();
  const message = [
    `Timed out waiting for ${label} after ${timeoutMs}ms.`,
    lastError instanceof Error ? `Last error: ${lastError.message}` : undefined,
    extra ? `Container logs:\n${extra}` : undefined,
  ]
    .filter((value): value is string => Boolean(value))
    .join("\n\n");

  throw new Error(message);
}

function resolveDockerPort(containerName: string, containerPort: string): number {
  const output = runDockerCommand(["port", containerName, `${containerPort}/tcp`]).trim();
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const match = line.match(/:(\d+)$/);
    if (match) {
      return Number(match[1]);
    }
  }

  throw new Error(
    `Unable to resolve host port for container "${containerName}" port "${containerPort}". Output: ${output}`,
  );
}

function runDockerCommand(
  args: string[],
  options: { allowFailure?: boolean | undefined } = {},
): string {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
  });

  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      [
        `Docker command failed: docker ${args.join(" ")}`,
        result.stderr.trim(),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
