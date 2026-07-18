import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { ImageSourceInput } from '@/storage/project-image-storage';

export class ImagePermissionError extends Error {
  constructor(message: string) { super(message); this.name = 'ImagePermissionError'; }
}

const pickerOptions = { mediaTypes: ['images'] as ImagePicker.MediaType[], allowsMultipleSelection: false, allowsEditing: false, quality: 1 };

/** 相册不预先索权；相机仅在用户点击后、且仅 Native 端请求权限。 */
export async function chooseImageFromLibrary(): Promise<ImageSourceInput | null> {
  const result = await ImagePicker.launchImageLibraryAsync(pickerOptions);
  return result.canceled ? null : toImageSource(result.assets[0], 'library');
}

export async function takeImageWithCamera(): Promise<ImageSourceInput | null> {
  if (Platform.OS !== 'web') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new ImagePermissionError(permission.canAskAgain ? '未获得相机权限，无法拍摄图纸。' : '相机权限已被拒绝，请在系统设置中允许 BeadNav 使用相机。');
    }
  }
  const result = await ImagePicker.launchCameraAsync(pickerOptions);
  return result.canceled ? null : toImageSource(result.assets[0], 'camera');
}

function toImageSource(asset: ImagePicker.ImagePickerAsset, source: ImageSourceInput['source']): ImageSourceInput {
  return {
    uri: asset.uri,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    fileSize: asset.fileSize,
    width: asset.width,
    height: asset.height,
    source,
  };
}
