import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_WAIT_MS,
  runNavTransition,
  waitForContent,
} from "./navTransition";
import { LoadingState } from "./states/StatusScreens";
import { ListSkeleton } from "./states/ListSkeleton";
import { ClinicSkeleton } from "./screens/clinic/ClinicSkeleton";

/**
 * DEC-359: a transição anima o conteúdo e não o carregando. A fotografia da tela nova espera
 * que nenhum carregando (`aria-busy="true"`) fique no conteúdo, com teto.
 */
function mountMain(html: string): HTMLElement {
  const main = document.createElement("main");
  main.id = "panel-main";
  main.innerHTML = html;
  document.body.appendChild(main);
  return main;
}

afterEach(() => {
  document.getElementById("panel-main")?.remove();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  delete document.documentElement.dataset.nav;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("waitForContent (DEC-359)", () => {
  it("sem carregando, resolve já", async () => {
    mountMain("<p>Ficha</p>");
    const t0 = performance.now();
    await waitForContent(5000);
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it("com carregando, espera que ele saia", async () => {
    const main = mountMain('<div aria-busy="true">Carregando contato…</div>');
    let resolved = false;
    const p = waitForContent(5000).then(() => {
      resolved = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(resolved).toBe(false);
    main.innerHTML = "<p>Ficha</p>";
    await p;
    expect(resolved).toBe(true);
  });

  it("um carregando seguido de outro continua a esperar", async () => {
    const main = mountMain('<div aria-busy="true">Identificando você…</div>');
    let resolved = false;
    const p = waitForContent(5000).then(() => {
      resolved = true;
    });
    main.innerHTML = '<div aria-busy="true">Abrindo contato…</div>';
    await new Promise((r) => setTimeout(r, 20));
    expect(resolved).toBe(false);
    main.querySelector("div")!.setAttribute("aria-busy", "false");
    await p;
    expect(resolved).toBe(true);
  });

  it("passado o teto, resolve mesmo com carregando", async () => {
    vi.useFakeTimers();
    mountMain('<div aria-busy="true">Carregando…</div>');
    let resolved = false;
    void waitForContent().then(() => {
      resolved = true;
    });
    await vi.advanceTimersByTimeAsync(CONTENT_WAIT_MS - 1);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe(true);
  });

  it("um carregando fora do conteúdo (cabeçalho, barra) não segura a transição", async () => {
    mountMain("<p>Ficha</p>");
    const outside = document.createElement("div");
    outside.setAttribute("aria-busy", "true");
    document.body.appendChild(outside);
    await waitForContent(5000);
    outside.remove();
  });
});

describe("runNavTransition espera o conteúdo (DEC-359)", () => {
  it("a ficha e o Agendar só são fotografados quando o carregando sai", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const main = mountMain("");
    let captured: string | null = null;
    (document as { startViewTransition?: unknown }).startViewTransition = (
      cb: () => void | Promise<void>,
    ) => {
      const finished = Promise.resolve(cb()).then(() => {
        captured = main.textContent;
      });
      return { finished };
    };
    for (const [from, to] of [
      ["/c/t1/clientes", "/c/t1/clientes/k1"],
      ["/c/t1/clientes/k1", "/c/t1/clientes"],
      ["/c/t1/inicio", "/c/t1/agenda/agendar"],
      ["/c/t1/conversas", "/c/t1/conversas/abc"],
    ] as const) {
      captured = null;
      runNavTransition(from, to, () => {
        main.innerHTML = '<div aria-busy="true">Carregando…</div>';
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(captured).toBeNull();
      main.innerHTML = "<p>Conteúdo</p>";
      await new Promise((r) => setTimeout(r, 20));
      expect(captured).toBe("Conteúdo");
    }
  });
});

describe("todo carregando de tela inteira se anuncia como ocupado (DEC-359)", () => {
  it("LoadingState, ListSkeleton e ClinicSkeleton levam aria-busy", () => {
    for (const el of [
      <LoadingState key="l" />,
      <ListSkeleton key="s" />,
      <ClinicSkeleton key="c" shape="index" label="Carregando" delayMs={0} />,
    ]) {
      const { container, unmount } = render(el);
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
      unmount();
    }
  });
});
