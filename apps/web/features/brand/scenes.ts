import {tools} from '../commerce/workbench/tools';
import {publicAssetUrl} from '@/lib/public-assets';

export const scenes=tools.map(({id,title,description,image})=>({
  id,name:title,description,tag:({ 'product-set':'风格统一', clone:'灵感再创作',detail:'卖点呈现','apparel-catalog':'服装展示' })[id],
  image:publicAssetUrl('/commerce/'+image+'.webp'),
}));
