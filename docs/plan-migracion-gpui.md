# Plan de migración de Blueprint Studio a GPUI

## Objetivo

Migrar gradualmente Blueprint Studio de Tauri/React a una aplicación nativa con GPUI. La prioridad es conservar el comportamiento y los datos del grafo —nodos, grupos, relaciones y enlaces—, además de la importación y exportación compatibles con `draft.yaml`. No es necesario reproducir la estética de React Flow.

La aplicación web/Tauri debe seguir disponible durante la migración. No se retirará hasta que se haya decidido explícitamente el cambio y las funciones necesarias estén cubiertas en GPUI.

## Decisiones de arquitectura

- Mantener GPUI en el crate independiente `gpui-app/`, sin acoplarlo al shell Tauri.
- Usar un canvas propio en GPUI para nodos y enlaces. No incorporar GPUiFlow mientras su compatibilidad con la versión de GPUI fijada no sea adecuada.
- Tratar el YAML de Blueprint como formato de intercambio y preservar los datos y cláusulas que el editor nativo todavía no modele.
- Guardar la información visual del canvas en metadatos compatibles con el formato de layout existente.
- Mantener las versiones web y Tauri operativas en paralelo hasta completar la paridad requerida.

## Estado actual

### Implementado en GPUI

- Crate nativo separado y comandos `gpui:dev` / `gpui:build`.
- Importación y exportación de YAML, con posiciones y grupos del canvas.
- Canvas con nodos movibles, selección individual y múltiple con Shift/Ctrl+clic, zoom, desplazamiento, minimapa navegable y conexiones entre nodos. El clic del minimapa se convierte usando los límites reales del mapa, con prueba de ida y vuelta entre nodos y sus coordenadas proyectadas.
- Las tarjetas de modelos muestran todas las columnas y ajustan su altura para evitar ocultarlas.
- Grupos con nombres y namespaces, botones para añadir la selección a un grupo existente y desagrupar; las acciones se ajustan a varias filas para no quedar recortadas en el panel.
- La selección múltiple se conserva al cambiar su modo, permite crear un grupo desde la barra y añadir nodos a grupos existentes desde el panel de grupos.
- Edición de nombres y tipos de campo, atributos, modificadores, valores por defecto, comentarios y cláusulas adicionales.
- Selectores para tipos de campo, tipos y destinos de relaciones, y modelo asociado al controlador.
- Inspector de modelos: clave primaria, timestamps, soft deletes, seeder, metadatos y edición YAML de `indexes`.
- Inspector de controladores: tipo, acciones web/API, sentencias, `__invoke`, métodos personalizados y metadatos.
- Al cambiar el tipo de controlador se conserva el cuerpo de `__invoke` como método personalizado; desactivar una acción conserva sus sentencias.
- Undo/redo para cambios persistidos del workspace, con botones, atajos de teclado e historial limitado a 100 estados.
- Barra superior compacta con menús de Archivo, Editar, Agregar, Organizar y Vista.
- Diálogos nativos y guardado local del espacio de trabajo.
- Pruebas de dominio, campos, metadatos de modelos y conservación de sentencias/acciones del controlador.

### Pendiente o por verificar

- **Bloqueante de usabilidad:** el scroll no funciona en el panel izquierdo de grupos ni en el inspector de nodos. Los intentos de limitar el layout y separar el viewport de su contenido no han resuelto el problema observado. No marcar esta tarea como completada hasta verificar el scroll en ejecución.
- Probar en la aplicación en ejecución los nuevos controles de modelos y controladores, incluyendo YAML importado con opciones no reconocidas.
- Verificar visualmente los botones y atajos de undo/redo en la ventana GPUI.
- Verificar visualmente que los clics en distintas zonas del minimapa centren el canvas en la zona correspondiente, además de tarjetas con muchos campos.
- Comparar las operaciones disponibles en GPUI con las de la aplicación React y priorizar las brechas que impidan el flujo principal.

## Etapas de trabajo

### 1. Estabilizar el grafo y el intercambio YAML

- Mantener la importación/exportación de modelos, controladores, campos, relaciones y secciones desconocidas.
- Preservar relaciones y vínculos controlador-modelo al mover o editar nodos.
- Mantener grupos y posiciones al exportar e importar el layout.
- Añadir pruebas de regresión para estructuras YAML representativas de la aplicación web.

**Criterio de aceptación:** un proyecto exportado desde React se puede abrir en GPUI, editar en lo esencial y volver a exportar sin perder relaciones, grupos, posiciones ni cláusulas no editadas.

### 2. Completar la interacción del canvas y los grupos

- Resolver y verificar el scroll independiente de grupos e inspector.
- Verificar arrastre de nodos, conexiones, pan, zoom y selección con distintos tamaños de ventana.
- Comprobar la navegación del minimapa después de convertir el clic desde sus límites reales.
- Verificar que se pueda crear un grupo, añadirle una selección existente y desagruparlo desde el panel.

**Criterio de aceptación:** los paneles largos se pueden desplazar con rueda/trackpad sin mover el canvas; los clics del minimapa centran el canvas en la ubicación señalada; las acciones de grafo y grupo actualizan el mismo workspace y sobreviven a guardar/reabrir.

### 3. Alcanzar la edición principal de modelos y relaciones

- Validar en ejecución los campos: nombre, tipo, atributos, `nullable`, `unique`, `index`, `unsigned`, `primary`, `useCurrent`, `default`, comentario y extras.
- Revisar valores entrecomillados y cláusulas no reconocidas para evitar normalizaciones destructivas.
- Verificar los selectores de tipo y destino de relación y el selector de modelo de controlador.
- Implementados controles de clave primaria, timestamps, soft deletes, seeder, metadatos y edición YAML de `indexes`; falta su comprobación visual en ejecución.

**Criterio de aceptación:** se pueden construir y editar modelos y relaciones sin tener que modificar YAML manualmente para las operaciones habituales, y la exportación conserva información que no se editó.

### 4. Migrar funciones de controladores

- Inventariar las opciones de controlador disponibles en React: tipo/recurso, acciones, métodos, políticas, relaciones padre y sentencias.
- Implementados controles GPUI para tipo/recurso, acciones web/API, sentencias, `__invoke`, métodos personalizados, modelo asociado y metadatos.
- Conservar opciones desconocidas durante la importación/exportación y mantener sentencias al desactivar acciones o cambiar entre `__invoke` y métodos personalizados.
- Añadidas pruebas para preservar sentencias, acciones desconocidas y el cuerpo de `__invoke`.
- Falta comprobar los flujos en la ventana GPUI y comparar las opciones con React.

**Criterio de aceptación:** los proyectos con controladores se pueden revisar y editar en GPUI sin perder sus opciones ni sentencias; pendiente de verificación visual en ejecución.

### 5. Cerrar brechas funcionales y preparar adopción

- Comparar las funciones de la aplicación React/Tauri con GPUI y priorizar plantillas, metadatos, importación/exportación y validaciones necesarias.
- Evaluar por separado AI/MCP y colaboración; no bloquear la migración del editor de grafos por funciones avanzadas opcionales.
- Undo/redo ya está integrado para los cambios persistidos; verificar el comportamiento de sus controles y atajos en ejecución.
- Probar compilación y ejecución en las plataformas objetivo, y documentar requisitos y limitaciones.
- Decidir explícitamente si GPUI está listo para convertirse en el cliente principal; mantener web/Tauri disponible hasta esa decisión.

**Criterio de aceptación:** las funciones requeridas tienen cobertura de pruebas, los proyectos existentes mantienen compatibilidad y las limitaciones restantes están documentadas antes de cualquier retirada de React/Tauri.

## Verificación para cada cambio

- Ejecutar `cargo fmt --check` y `cargo test --manifest-path gpui-app/Cargo.toml`.
- Ejecutar `cargo check --manifest-path gpui-app/Cargo.toml`.
- Ejecutar `npm test` cuando el cambio pueda afectar el formato de intercambio o la aplicación web.
- Usar un `CARGO_TARGET_DIR` ubicado en un filesystem compatible con Cargo si el workspace está en exFAT.
- Para cambios de interacción, comprobar el comportamiento en la ventana GPUI; una compilación correcta por sí sola no demuestra que scroll, selección o gestos funcionen.

## Compilacion
- Para compilar GPUI, ejecutar `cargo build --release --manifest-path gpui-app/Cargo.toml`.
- Para compilar la aplicación web/Tauri, ejecutar `npm run build` en el directorio raíz del proyecto.