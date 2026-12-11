import React, { Component, useMemo, useRef } from "react";
import { useExtensionHostStore } from "./host";
import type {
  DesktopSlotName,
  DesktopSlotPropsMap,
  SlotContribution,
} from "./types";

interface BoundaryProps {
  extensionId: string;
  slotName: DesktopSlotName;
  renderFallback: () => React.ReactNode;
  children: React.ReactNode;
}

interface BoundaryState {
  hasError: boolean;
}

class ExtensionErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    useExtensionHostStore
      .getState()
      .recordSlotError(this.props.extensionId, this.props.slotName, error);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return this.props.renderFallback();
    }
    return this.props.children;
  }
}

function useStableDefaultComponent<P extends Record<string, unknown>>(
  fallback: ((props: P) => React.ReactNode) | undefined,
  props: P
): React.ComponentType<Partial<P>> {
  const fallbackRef = useRef(fallback);
  const propsRef = useRef(props);
  fallbackRef.current = fallback;
  propsRef.current = props;

  return useMemo(
    () =>
      function SlotDefaultComponent(overrideProps: Partial<P>) {
        if (!fallbackRef.current) return null;
        return (
          <>
            {fallbackRef.current({
              ...propsRef.current,
              ...(overrideProps || {}),
            })}
          </>
        );
      },
    []
  );
}

function useStableInnerComponent(
  element: React.ReactNode
): React.ComponentType<Record<string, unknown>> {
  const ref = useRef<React.ReactNode>(element);
  ref.current = element;

  return useMemo(
    () =>
      function SlotInnerComponent() {
        return <>{ref.current}</>;
      },
    []
  );
}

function SlotReplaceRenderer<K extends DesktopSlotName>({
  contrib,
  props,
  fallback,
}: {
  contrib: SlotContribution;
  props: DesktopSlotPropsMap[K];
  fallback?: (props: DesktopSlotPropsMap[K]) => React.ReactNode;
}) {
  const DefaultComponent = useStableDefaultComponent(
    fallback as ((p: Record<string, unknown>) => React.ReactNode) | undefined,
    props as unknown as Record<string, unknown>
  );
  return <>{contrib.render({ ...props, DefaultComponent })}</>;
}

function SlotWrapRenderer<K extends DesktopSlotName>({
  contrib,
  props,
  innerElement,
}: {
  contrib: SlotContribution;
  props: DesktopSlotPropsMap[K];
  innerElement: React.ReactNode;
}) {
  const Inner = useStableInnerComponent(innerElement);
  return <>{contrib.render(props, Inner)}</>;
}

function SlotAppendRenderer<K extends DesktopSlotName>({
  contrib,
  props,
}: {
  contrib: SlotContribution;
  props: DesktopSlotPropsMap[K];
}) {
  return <>{contrib.render(props)}</>;
}

const EMPTY_CONTRIBS: SlotContribution[] = [];

export function Slot<K extends DesktopSlotName>({
  name,
  props,
  fallback,
}: {
  name: K;
  props: DesktopSlotPropsMap[K];
  fallback?: (props: DesktopSlotPropsMap[K]) => React.ReactNode;
}): React.ReactElement | null {
  const safeMode = useExtensionHostStore((s) => s.safeMode);
  const contribs = useExtensionHostStore((s) => s.slots[name] ?? EMPTY_CONTRIBS);

  // Fast path: safe mode or no extension touching this slot -> render built-in directly
  if (safeMode || contribs.length === 0) {
    if (!fallback) return null;
    const out = fallback(props);
    return out === null || out === undefined ? null : <>{out}</>;
  }

  const replacer = contribs.find((c) => c.kind === "replace");
  const wrappers = contribs.filter((c) => c.kind === "wrap");
  const appenders = contribs.filter((c) => c.kind === "append");

  let coreNode: React.ReactNode = replacer ? null : fallback ? fallback(props) : null;

  if (replacer) {
    coreNode = (
      <ExtensionErrorBoundary
        key={`${replacer.id}:${replacer.version}`}
        extensionId={replacer.extensionId}
        slotName={name}
        renderFallback={() => (fallback ? fallback(props) : null)}
      >
        <SlotReplaceRenderer
          contrib={replacer}
          props={props}
          fallback={fallback}
        />
      </ExtensionErrorBoundary>
    );
  }

  // Apply wrappers (lowest priority closest to core, highest priority outermost)
  for (let i = wrappers.length - 1; i >= 0; i -= 1) {
    const wrapper = wrappers[i];
    const previousNode = coreNode;
    coreNode = (
      <ExtensionErrorBoundary
        key={`${wrapper.id}:${wrapper.version}`}
        extensionId={wrapper.extensionId}
        slotName={name}
        renderFallback={() => previousNode}
      >
        <SlotWrapRenderer
          contrib={wrapper}
          props={props}
          innerElement={previousNode}
        />
      </ExtensionErrorBoundary>
    );
  }

  if (appenders.length === 0) {
    return coreNode === null || coreNode === undefined ? null : <>{coreNode}</>;
  }

  return (
    <>
      {coreNode}
      {appenders.map((contrib) => (
        <ExtensionErrorBoundary
          key={`${contrib.id}:${contrib.version}`}
          extensionId={contrib.extensionId}
          slotName={name}
          renderFallback={() => null}
        >
          <SlotAppendRenderer contrib={contrib} props={props} />
        </ExtensionErrorBoundary>
      ))}
    </>
  );
}
