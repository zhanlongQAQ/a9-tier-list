// [Layer: App Bootstrap]
// Init
loadPreferences();
applyTheme(state.theme);
const _mig = migrateStoredOverrides();
loadUndoState();
document.getElementById("metaSub").textContent =
  `全车库 ${RAW_DATA.cars.length} 辆 · 9 大多人段位 + 6 大等级 · 榜单采集 ${RAW_DATA.updated_tiers || "-"}`;
render();
if (_mig.changed) {
  showToast(`🔧 已自动校准本地旧缓存中的 ${_mig.fixedCount + _mig.droppedCount} 条异常/过期记录`, 3600);
}
