# 🧭 Diagrama de arquitectura

Diagrama de la arquitectura de **Sidedock** (extensión de GNOME Shell 50).

## Archivos

| Archivo | Uso |
|---|---|
| [`sidedock-arquitectura.html`](sidedock-arquitectura.html) | Fuente de verdad autocontenida (HTML + SVG + fuentes e iconos embebidos). Se abre offline en cualquier navegador. |
| [`sidedock-arquitectura.png`](sidedock-arquitectura.png) | Exportación PNG para tema claro, generada desde el HTML. |
| [`sidedock-arquitectura-dark.png`](sidedock-arquitectura-dark.png) | Exportación PNG para tema oscuro, generada desde el HTML. |

El diagrama resume el ciclo de vida de la extensión, la barra como
orquestadora de monitores y paneles, la configuración compartida por GSettings
y las fuentes locales y remotas de cada bloque. La explicación detallada está
en [`ARCHITECTURE.md`](../../ARCHITECTURE.md).

## Cómo regenerarlo

Los PNG se obtienen renderizando el HTML con Chromium headless (por ejemplo,
con Playwright y la skill `stack-diagram`). No se editan a mano. Si cambia la
arquitectura:

1. Actualiza el borrador del diagrama y vuelve a compilarlo en
   `sidedock-arquitectura.html` con las fuentes e iconos embebidos.
2. Renderiza de nuevo los PNG claro y oscuro con el selector `.canvas` a
   escala 2.
3. Revisa que no haya etiquetas solapadas, iconos blancos sobre fondo blanco
   ni nodos fuera de su grupo.

## Créditos de iconos

- **Docker** y **OpenCode**: [svgl](https://svgl.app).
- **GNOME**: [gilbarbara/logos](https://github.com/gilbarbara/logos).
- **Lucide** (iconos de usuario, preferencias, consumos, puertos, clima,
  paneles, energía, servidor, base de datos y globo): [lucide.dev](https://lucide.dev) (licencia ISC).
- **Icono de Sidedock**: SVG propio del repositorio (`icons/sidedock.svg`).

Las marcas y logotipos pertenecen a sus respectivos propietarios. El diagrama
fue generado con la skill
[`stack-diagram`](https://github.com/caru-ini/stack-diagram).
