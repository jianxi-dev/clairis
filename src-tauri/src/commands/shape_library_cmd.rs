use tauri::AppHandle;

use crate::config::config_base;
use crate::errors::AppError;
use crate::shape_library::{self, PickedShapeSvg, ShapeLibraryLoad, UserShape};

#[tauri::command]
pub fn load_shape_library(app: AppHandle) -> ShapeLibraryLoad {
    shape_library::load_shape_library_at(&config_base(&app))
}

#[tauri::command]
pub fn add_shape_library_item(
    app: AppHandle,
    item: UserShape,
) -> Result<ShapeLibraryLoad, AppError> {
    shape_library::add_shape_library_item_at(&config_base(&app), item)
}

#[tauri::command]
pub fn remove_shape_library_item(app: AppHandle, id: String) -> Result<ShapeLibraryLoad, AppError> {
    shape_library::remove_shape_library_item_at(&config_base(&app), &id)
}

#[tauri::command]
pub fn restore_shape_library(
    app: AppHandle,
    id: Option<String>,
    snapshot: Option<String>,
) -> Result<ShapeLibraryLoad, AppError> {
    shape_library::restore_shape_library_at(&config_base(&app), id.as_deref(), snapshot.as_deref())
}

#[tauri::command]
pub async fn pick_shape_library_svg(app: AppHandle) -> Result<Option<PickedShapeSvg>, AppError> {
    shape_library::pick_svg_file(&app)
}
