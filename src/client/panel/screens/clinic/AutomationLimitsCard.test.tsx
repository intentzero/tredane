import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AbuseLimitsDto, PanelApi } from "../../api";
import { AutomationLimitsCard } from "./AutomationLimitsCard";

afterEach(cleanup);

const limits = {
  windowHours: 24,
  aiDraftsPerContact: 5,
  futureAppointmentsPerContact: 3,
  pendingPixPerContact: 1,
  pendingProposalsPerContact: 1,
  proposalsPerContact: 5,
  proposalsPerClinic: 50,
};

const view = {
  enabled: true,
  autoBookPaused: false,
  limits,
  caps: limits,
  platformCeilings: limits,
} as unknown as AbuseLimitsDto;

const api = { getClinicAbuseLimits: async () => view } as unknown as PanelApi;

describe("AutomationLimitsCard", () => {
  it("esconde os números até pedir «Personalizar»", async () => {
    const user = userEvent.setup();
    render(
      <AutomationLimitsCard
        tenantId="clinic-demo-a"
        api={api}
        generation={1}
      />,
    );
    const toggle = await screen.findByRole("button", {
      name: /^Personalizar os \d+ limites$/,
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Salvar números" })).toBeNull();
    expect(
      screen.getByRole("switch", { name: "Limitar excessos" }),
    ).toBeTruthy();
    await user.click(toggle);
    // DEC-377: o «Salvar números» só aparece, na barra fixa, com mudanças por salvar.
    expect(screen.queryByRole("button", { name: "Salvar números" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Ocultar os números" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("mudar um número mostra a barra; «Descartar» volta ao salvo; «Salvar» grava (DEC-377)", async () => {
    const user = userEvent.setup();
    const patch = vi.fn(async (_t: string, body: Record<string, unknown>) => ({
      ...view,
      limits: { ...limits, ...body },
    }));
    const api2 = {
      getClinicAbuseLimits: async () => view,
      patchClinicAbuseLimits: patch,
    } as unknown as PanelApi;
    render(<AutomationLimitsCard tenantId="clinic-demo-a" api={api2} generation={1} />);
    await user.click(await screen.findByRole("button", { name: /^Personalizar/ }));
    const janela = screen.getByRole("spinbutton", { name: "Janela (horas)" }) as HTMLInputElement;
    await user.clear(janela);
    await user.type(janela, "12");
    const bar = screen.getByRole("region", { name: "Alterações por salvar" });
    expect(within(bar).getByText("1 alteração")).toBeTruthy();
    await user.click(within(bar).getByRole("button", { name: "Descartar" }));
    expect(janela.value).toBe("24");
    expect(screen.queryByRole("region", { name: "Alterações por salvar" })).toBeNull();
    await user.clear(janela);
    await user.type(janela, "12");
    await user.click(screen.getByRole("button", { name: "Salvar números" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]![1]).toMatchObject({ windowHours: 12 });
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Alterações por salvar" })).toBeNull(),
    );
  });
});
