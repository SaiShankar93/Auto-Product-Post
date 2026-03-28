# Django Integration Guide for AI Agent

This guide is for Django developers who need to integrate the AI Product Agent into an existing or new Django e-commerce platform.

## 1. Integration Logic
The AI Agent acts as an external service that "pushes" products to your Django app. It sends standardized JSON payloads via `POST` requests.

### Authentication
The agent can send an `Authorization` header with every request. You should verify this in your Django views or middleware.
- **Agent Config**: `DJANGO_API_KEY`
- **Header Sent**: `Authorization: Api-Key <YOUR_KEY>`

## 2. Recommended Model Schema
To support all features of the agent (deduplication, rich specs, multiple images), your `Product` model should include the following:

```python
from django.db import models
from django.utils.text import slugify

class Product(models.Model):
    # CRITICAL: Used to prevent duplicates from AliExpress
    external_id = models.CharField(max_length=100, unique=True, help_text="AliExpress Product ID")
    
    name = models.CharField(max_length=500)
    slug = models.SlugField(max_length=600, unique=True)
    description = models.TextField(blank=True, null=True)
    short_description = models.TextField(blank=True, null=True)
    
    price = models.DecimalField(max_digits=12, decimal_places=2)
    compare_at_price = models.DecimalField(max_digits=12, decimal_places=2, blank=True, null=True)
    currency = models.CharField(max_length=10, default='USD')
    
    category = models.CharField(max_length=200, db_index=True)
    brand = models.CharField(max_length=200, default='AliExpress')
    sku = models.CharField(max_length=200, unique=True)
    
    # Store image URLs as a list
    images = models.JSONField(default=list)
    
    # Store technical specs as a key-value map
    specifications = models.JSONField(default=dict, blank=True)
    
    source_url = models.URLField(max_length=1000)
    
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name
```

## 3. API Implementation (DRF)
We recommend using **Django Rest Framework (DRF)** for the endpoint.

### Serializer
```python
from rest_framework import serializers
from .models import Product

class ProductImportSerializer(serializers.ModelSerializer):
    class Meta:
        model = Product
        fields = '__all__'

    def create(self, validated_data):
        # Use update_or_create to ensure no duplicates
        external_id = validated_data.get('external_id')
        product, created = Product.objects.update_or_create(
            external_id=external_id,
            defaults=validated_data
        )
        return product
```

### View
```python
from rest_framework import status
from rest_framework.response import Response
from rest_framework.decorators import api_view, permission_classes
from .serializers import ProductImportSerializer

@api_view(['POST'])
def import_product(request):
    # Optional: Basic Auth Check
    # if request.headers.get('Authorization') != "Api-Key YOUR_SECRET":
    #     return Response(status=status.HTTP_403_FORBIDDEN)

    serializer = ProductImportSerializer(data=request.data)
    if serializer.is_valid():
        serializer.save()
        return Response({"success": True}, status=status.HTTP_201_CREATED)
    
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
```

## 4. Expected JSON Payload
The agent sends the following structure:

```json
{
  "external_id": "ALI-100500123456",
  "name": "Luxury Mechanical Watch",
  "slug": "luxury-mechanical-watch",
  "description": "Full stainless steel, waterproof mechanical watch...",
  "short_description": "Mechanical watch with sapphire glass.",
  "price": 120.50,
  "compare_at_price": 180.00,
  "currency": "USD",
  "category": "Watches",
  "brand": "AliExpress",
  "sku": "SKU-998877",
  "images": [
    "https://ae01.alicdn.com/kf/image1.jpg",
    "https://ae01.alicdn.com/kf/image2.jpg"
  ],
  "specifications": {
    "Waterproof": "50m",
    "Movement": "Automatic",
    "Case Material": "Stainless Steel"
  },
  "source_url": "https://www.aliexpress.com/item/123456.html"
}
```

## 5. Deployment Notes
1.  **CORS**: If the agent and Django are on different domains, ensure your Django app allows the agent's server IP/domain in `CORS_ALLOWED_ORIGINS`.
2.  **Rate Limiting**: The agent sends products in batches (default: 5 products every 30 seconds). You can adjust this in the agent's `.env` or via API.
3.  **Image Processing**: If you want to download Ali images to your own S3/Media storage, we recommend doing this in a Django signal (`post_save`) or a background task (Celery) after the product is created.
